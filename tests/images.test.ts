import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {inspectRaster,readRaster,mediaPath,MAX_IMAGE_BYTES} from '../src/images.ts';
import {sanitizeRich,renderBody} from '../src/editor.ts';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64');
test('raster headers and size limits are enforced without trusting names',()=>{
 assert.deepEqual(inspectRaster(png),{mime:'image/png',width:1,height:1});
 assert.equal(inspectRaster(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>')),null);
 assert.equal(inspectRaster(png.subarray(0,png.length-1)),null);
 assert.equal(inspectRaster(Buffer.concat([png,Buffer.from('<script>x</script>')])),null);
 const oversized=Buffer.from(png);oversized.writeUInt32BE(4097,16);assert.equal(inspectRaster(oversized),null);
 assert.equal(inspectRaster(new Uint8Array(MAX_IMAGE_BYTES+1)),null);
 // Minimal marker/container fixtures for header inspection, not full decode.
 const jpeg=Buffer.from([255,216,255,192,0,11,8,0,1,0,2,1,1,17,0,255,218,0,8,1,1,0,0,63,0,1,255,217]);
 assert.deepEqual(inspectRaster(jpeg),{mime:'image/jpeg',width:2,height:1});
 const webp=Buffer.alloc(30);webp.write('RIFF');webp.writeUInt32LE(22,4);webp.write('WEBP',8);webp.write('VP8L',12);webp.writeUInt32LE(10,16);webp[20]=47;webp.writeUInt32LE(1,21);
 assert.deepEqual(inspectRaster(webp),{mime:'image/webp',width:2,height:1});
 webp.writeUInt32LE(100,16);assert.equal(inspectRaster(webp),null);
});
test('bounded stream verifies exact bytes and rejects malformed payload',async()=>{
 const stream=(bytes:Uint8Array)=>new ReadableStream<Uint8Array>({start(c){c.enqueue(bytes.subarray(0,20));c.enqueue(bytes.subarray(20));c.close();}});
 const r=await readRaster(stream(png),png.length);assert.ok(r);assert.equal(r.info.mime,'image/png');assert.deepEqual(Buffer.from(r.data),png);
 assert.equal(await readRaster(stream(png),png.length+1),null);assert.equal(await readRaster(stream(png),png.length-1),null);
});
test('rich image output is restricted to active same-post attachments',()=>{
 const scope={postId:7,ids:new Set([9])},src=mediaPath(7,9);
 const raw='<p>text<img src="'+src+'" alt="&lt;img&gt;" onerror="x" srcset="//evil.invalid/a 1x" style="position:fixed"><img src="/media/8/9"><img src="/media/7/10"><img src="https://example.invalid/x"><img src="data:image/png;base64,x"></p>';
 const r=sanitizeRich(raw,scope)!;assert.ok(r.html.includes('src="'+src+'" alt="&lt;img&gt;" loading="lazy" decoding="async"'));
 assert.equal((r.html.match(/<img /g)||[]).length,1);assert.ok(!r.html.includes('onerror'));assert.ok(!r.html.includes('srcset'));assert.ok(!r.html.includes('style='));
 assert.equal(sanitizeRich('<img src="'+src+'">'),null);assert.ok(sanitizeRich('<img src="'+src+'">',scope)?.text.includes('[이미지]'));
 assert.equal(sanitizeRich(('<img src="'+src+'">').repeat(11),scope),null);
 assert.ok(!renderBody({body:r.text,body_html:r.html},{postId:7,ids:new Set()}).includes('<img '));
 assert.deepEqual(sanitizeRich(r.html,scope),r);
});
test('migration reserves image metadata and prevents cross-post copy references',()=>{
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync('migrations').filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync('migrations/'+f,'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa','qa@example.invalid','QA','fixture','admin',10);INSERT INTO posts(id,board_id,author_id,title,body,body_html) VALUES(1,2,1,'image','text','<p>text<img src=\"/media/1/1\"></p>');INSERT INTO attachments(id,post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(1,1,1,'test','a.png',70,'image/png')");
 assert.equal(db.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get()!.used_bytes,70);
 assert.throws(()=>db.exec("UPDATE attachments SET image_mime='image/jpeg' WHERE id=1"),/attachment_image_immutable/);
 assert.throws(()=>db.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(1,1,'x','a.svg',20,'image/svg+xml')"),/CHECK/);
 assert.throws(()=>db.exec("INSERT INTO posts(board_id,author_id,title,body,body_html,copied_from,copy_request) SELECT 2,1,title,body,body_html,id,'bad' FROM posts WHERE id=1"),/post_copy_policy/);
 db.exec("INSERT INTO posts(board_id,author_id,title,body,body_html,copied_from,copy_request) SELECT 2,1,title,body,NULL,id,'good' FROM posts WHERE id=1");
 assert.equal(db.prepare('SELECT body_html FROM posts WHERE copied_from=1').get()!.body_html,null);
 db.close();
});
