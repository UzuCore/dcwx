// Disposable production snapshot; no remote reads, writes, or real R2 traffic.
// Measure D1 transport count for downloads and exercise authorization paths.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
const root=process.env.CB_PERF_ROOT||'',phase=process.argv[2];
assert.match(root,/CloudBoard-perf-v44-[a-f0-9]{32}$/);assert.ok(['before','after'].includes(phase));
const {db}=restoreTrustedDump(join(root,'review.sql'));
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {build}=wr('esbuild');
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
let trips=0,queries=0,sqlMs=0,gets=0;
const run=s=>{queries++;const start=performance.now();try{return db.prepare(s.sql).all(...s.args)}finally{sqlMs+=performance.now()-start}};
function prepared(sql,args=[]){const self={sql,args,bind(...a){return prepared(sql,a)},async all(){trips++;return {results:run(self),success:true}},async first(){trips++;return run(self)[0]??null},async run(){trips++;return {results:run(self),meta:{changes:0},success:true}}};return self}
const DB={prepare:prepared,async batch(stmts){trips++;return stmts.map(s=>({results:run(s),success:true,meta:{changes:0}}))}};
const session=id=>{const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(createHash('sha256').update(t).digest('hex'),id);return 'cb_session='+t+'; cb_csrf='+'a'.repeat(64)};
const guest='cb_csrf='+'a'.repeat(64);
try{
 verifyDatabase(db);
 db.exec("UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','download_counts_enabled');");
 const admin=session(1),member=session(419);
 const otherId=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES('qa_download','qa-download@invalid.test','QA download','!fixture','member',2,unixepoch()) RETURNING id").get().id;
 const other=session(otherId);
 const patch=db.prepare("SELECT id FROM boards WHERE slug='patch'").get().id;
 const post=db.prepare("INSERT INTO posts(board_id,author_id,title,body) VALUES(?,419,'QA download','QA fixture') RETURNING id").get(patch).id;
 const aid=db.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state) VALUES(?,419,'files/qa-v44','fixture.txt',10,'active') RETURNING id").get(post).id;
 const url='/board/patch/post/'+post+'/attachments/'+aid;
 const rows=db.prepare("SELECT m.id,m.post_id,m.kind,m.object_key,m.bytes,json_extract(m.reference_json,'$.signature') signature,p.secret,p.author_id,b.slug,b.read_level,b.download_level FROM legacy_complete_media m JOIN posts p ON p.id=m.post_id JOIN boards b ON b.id=p.board_id WHERE m.object_key IS NOT NULL AND p.deleted=0 ORDER BY m.id").all();
 const bindings=db.prepare("SELECT a.id,a.post_id,a.object_key,a.bytes,a.image_mime,p.secret,p.author_id,b.slug,b.read_level,b.download_level FROM legacy_service_image_bindings l JOIN attachments a ON a.id=l.attachment_id JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id WHERE a.state='active' AND p.deleted=0").all();
 const objects=new Map();
 for(const m of rows)objects.set(m.object_key,{bytes:m.bytes,mime:m.kind==='image'?'image/'+m.signature:'application/octet-stream'});
 for(const a of bindings)objects.set(a.object_key,{bytes:a.bytes,mime:a.image_mime});
 objects.set('files/qa-v44',{bytes:10,mime:'application/octet-stream'});
 const FILES={async get(key){gets++;const m=objects.get(key);if(!m)return null;return {size:m.bytes,httpMetadata:{contentType:m.mime},body:new ReadableStream({start(c){c.enqueue(new Uint8Array(10));c.close()}})}}};
 async function get(path,cookie,expected){
  trips=queries=sqlMs=gets=0;
  const r=await worker.fetch(new Request('https://fixture.invalid'+path,{headers:{Cookie:cookie}}),{DB,FILES},{waitUntil(){}});
  await r.arrayBuffer();assert.equal(r.status,expected,path);
  if(expected===200)assert.equal(gets,1,path+' R2 lookup');else assert.equal(gets,0,path+' unauthorized R2 lookup');
  assert.equal(r.headers.get('cache-control'),'private, no-store',path);
  return {trips,queries,sqlMs};
 }
 const pub=rows.find(x=>x.kind==='file'&&!x.secret&&x.read_level===0&&x.download_level===0);
 const img=rows.find(x=>x.kind==='image'&&['png','jpeg','webp'].includes(x.signature)&&!x.secret&&x.read_level===0);
 const inline=bindings.find(x=>!x.secret&&x.read_level===0&&x.download_level===0);
 assert.ok(pub&&img&&inline,'Missing file fixtures');
 const archivePath=m=>'/board/'+m.slug+'/post/'+m.post_id+'/archive/'+m.id;
 const imagePath=m=>'/archive-image/'+m.post_id+'/'+m.id,inlinePath=m=>'/media/'+m.post_id+'/'+m.id;
 const scenarios=[['normal',url,guest,200],['normal-member',url,member,200],['archive-file',archivePath(pub),guest,200],['archive-image',imagePath(img),guest,200],['inline-image',inlinePath(inline),guest,200],['missing-inline','/media/'+post+'/99999999',guest,404],['missing-archive','/archive-image/'+post+'/99999999',guest,404],['missing-post',url.replace('/post/'+post+'/', '/post/99999999/'),guest,404]];
 const out=[];
 for(const [name,path,cookie,status] of scenarios){
  const times=[];let calls=0,statements=0;
  for(let i=0;i<6;i++){const m=await get(path,cookie,status);if(i){calls+=m.trips;statements+=m.queries;times.push(m.sqlMs)}}
  times.sort((a,b)=>a-b);out.push({name,trips:calls/5,queries:statements/5,medianSqlMs:+times[2].toFixed(3)});
 }
 let audit=0;
 // All original object routes, including restricted posts, are checked as
 // guest, unrelated verified member, and admin. Only metadata is simulated.
 if(phase==='after'){
  for(const m of rows){
   if(m.kind==='image'&&!['png','jpeg','webp'].includes(m.signature))continue;
   const p=m.kind==='file'?archivePath(m):imagePath(m);
   const level=m.kind==='file'?Math.max(m.read_level,m.download_level):m.read_level;
   await get(p,guest,!m.secret&&level===0?200:404);audit++;
   await get(p,other,!m.secret&&level<=2?200:404);audit++;
   await get(p,admin,200);audit++;
  }
  for(const a of bindings){
   await get(inlinePath(a),guest,!a.secret&&a.read_level===0?200:404);audit++;
   await get(inlinePath(a),other,!a.secret&&a.read_level<=2?200:404);audit++;
   await get(inlinePath(a),admin,200);audit++;
  }
  // Verify board, read, download and deletion states on a regular file.
  db.prepare('UPDATE boards SET download_level=3 WHERE id=?').run(patch);
  await get(url,guest,403);await get(url,other,403);await get(url,admin,200);audit+=3;
  db.prepare('UPDATE boards SET download_level=0 WHERE id=?').run(patch);
  const secretPost=db.prepare("INSERT INTO posts(board_id,author_id,title,body,secret) VALUES(?,419,'QA private download','QA fixture',1) RETURNING id").get(patch).id;
  const secretAid=db.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state) VALUES(?,419,'files/qa-v44-secret','fixture.txt',10,'active') RETURNING id").get(secretPost).id;
  objects.set('files/qa-v44-secret',{bytes:10,mime:'application/octet-stream'});
  const secretUrl='/board/patch/post/'+secretPost+'/attachments/'+secretAid;
  await get(secretUrl,other,404);await get(secretUrl,member,200);audit+=2;
  db.prepare('UPDATE posts SET deleted=1 WHERE id=?').run(post);
  await get(url,member,404);audit++;
 }
 const searchCases=[];
 for(const [name,cookie] of [['guest',guest],['member',member],['admin',admin]]){
  trips=queries=sqlMs=gets=0;
  const r=await worker.fetch(new Request('https://fixture.invalid/search?q=QA%20download&mode=title',{headers:{Cookie:cookie}}),{DB,FILES},{waitUntil(){}});
  assert.equal(r.status,200);assert.ok((await r.text()).includes('QA download'));
  searchCases.push({name,trips,queries});
 }
 const report={phase,cases:out,searchCases,audit,archiveObjects:rows.length,inlineBindings:bindings.length};
 writeFileSync(join(root,phase+'.json'),JSON.stringify(report));console.log(JSON.stringify(report));
}finally{db.close()}
