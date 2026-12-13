// Isolated real Hono routes, in-memory SQLite, no production writes.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const bundle=await wr('esbuild').build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const sql=new DatabaseSync(':memory:'),origin='https://fixture.invalid';
function prepare(query,args=[]){
 const run=()=>({results:sql.prepare(query).all(...args),success:true,meta:{changes:sql.prepare('SELECT changes() n').get().n}});
 return {query,args,bind(...a){return prepare(query,a)},async all(){return run()},async first(){return run().results[0]??null},async run(){return run()}};
}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64');
let reads=0;
const FILES={async get(){reads++;return {size:png.length,httpMetadata:{contentType:'image/png'},body:new Response(png).body}}};
const DB={prepare,async batch(stmts){sql.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
const token=()=>randomBytes(32).toString('hex'),hash=s=>createHash('sha256').update(s).digest('hex');
let checks=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
const client=id=>{const csrf=token(),session=id?token():'';if(id)sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(hash(session),id);return {csrf,session}};
async function req(path,c,fields){
 const r=await worker.fetch(new Request(origin+path,{method:fields?'POST':'GET',headers:{Cookie:'cb_csrf='+c.csrf+(c.session?'; cb_session='+c.session:''),Origin:origin,'Sec-Purpose':'prefetch','CF-Connecting-IP':c.csrf.slice(0,8),...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf:c.csrf})}:{})}),{DB,FILES,EDITOR_GPL:'1'},{waitUntil(){}});
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
try{
 for(const f of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('migrations/'+f,'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2); UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','points_enabled')");
 const admin=client(1),member=client(2),guest=client(0),board=sql.prepare("SELECT id FROM boards WHERE slug='free'").get().id,write='/board/free/write';
 const now=sql.prepare('SELECT unixepoch() n').get().n;
 const nonce=token().slice(0,32),freshNonce=token().slice(0,32);
 const stage=sql.prepare("INSERT INTO compose_uploads(compose_id,user_id,board_id,object_key,name,bytes,image_mime,updated_at) VALUES(?,2,?,?,?,?,'image/png',?) RETURNING id");
 const expired=stage.get(nonce,board,'files/expired','expired.png',png.length,now-86400).id;
 const fresh=stage.get(freshNonce,board,'files/fresh','fresh.png',png.length,now-86340).id;
 sql.prepare("UPDATE compose_uploads SET state='ready' WHERE id IN (?,?)").run(expired,fresh);
 check('write form has no related link fields and states 24 hour expiry',(await req(write,member)).body.includes('24시간')&&!(await req(write,member)).body.includes('name="link_1"'));
 check('expired preview denied before R2 read',(await req('/compose-media/'+expired,member)).status===404&&reads===0);
 check('still-valid preview works',(await req('/compose-media/'+fresh,member)).status===200&&reads===1);
 check('expired draft attachment missing from list',JSON.parse((await req('/board/free/compose-uploads?compose_id='+nonce,member)).body).items.length===0);
 check('expired compose publish denied',(await req(write,member,{title:'expired',body:'Body',compose_id:nonce,compose_files:JSON.stringify([expired])})).status===409);
 check('valid compose publish works',(await req(write,member,{title:'valid',body:'Body',compose_id:freshNonce,compose_files:JSON.stringify([fresh]),link_1:'javascript:alert(1)'})).status===303);
 check('published attachment preserved',sql.prepare("SELECT state FROM attachments WHERE object_key='files/fresh'").get().state==='active');
 const id=sql.prepare("INSERT INTO posts(board_id,author_id,title,body,link_1,link_2,link_1_hits,link_2_hits) VALUES(?,2,'Historic','Body','https://example.invalid/old-one','https://example.invalid/old-two',5,3) RETURNING id").get(board).id;
 const path='/board/free/post/'+id,oldLinks=()=>sql.prepare('SELECT link_1,link_2,link_1_hits,link_2_hits FROM posts WHERE id=?').get(id);
 const before=oldLinks();
 for(const c of [admin,member,guest]){
  const post=await req(path,c);
  check('historic post remains readable without related links',post.status===200&&!post.body.includes('https://example.invalid/old-one')&&!post.body.includes('post-links'));
  check('removed related redirect returns 404',(await req(path+'/link/1',c)).status===404&&(await req(path+'/link/2',c)).status===404);
 }
 check('edit form omits historic link fields',!(await req(path+'/edit',member)).body.includes('name="link_1"'));
 check('old edit fields are ignored',(await req(path+'/edit',member,{title:'Updated',body:'Body',link_1:'javascript:alert(1)',link_2:'https://example.invalid/new'})).status===303);
 assert.deepEqual(oldLinks(),before);console.log('PASS historic metadata and click counts preserved');checks++;
 const draft=token().slice(0,32);
 sql.prepare('INSERT INTO post_drafts(id,user_id,board_id,reply_to,title,payload) VALUES(?,2,?,0,?,?)').run(draft,board,'Draft',JSON.stringify({title:'Draft',body:'Text',link_1:'https://example.invalid/old-one',link_2:'https://example.invalid/old-two',compose_id:nonce,compose_files:JSON.stringify([expired])}));
 const loaded=JSON.parse((await req('/board/free/drafts?op=load&reply_to=0&id='+draft,member)).body).payload;
 check('legacy draft text preserved while link fields hidden',loaded.body==='Text'&&!('link_1' in loaded)&&!('link_2' in loaded)&&loaded.compose_id===nonce);
 check('foreign keys intact',sql.prepare('PRAGMA foreign_key_check').all().length===0);
 console.log('Compose expiry and removed related links E2E '+checks+' passed');
}finally{sql.close()}
