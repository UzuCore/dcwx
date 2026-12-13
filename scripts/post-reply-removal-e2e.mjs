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
const DB={prepare,async batch(stmts){sql.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
const token=()=>randomBytes(32).toString('hex'),hash=s=>createHash('sha256').update(s).digest('hex');
let checks=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
const client=id=>{const csrf=token(),session=id?token():'';if(id)sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(hash(session),id);return {csrf,session}};
async function req(path,c,fields){
 const r=await worker.fetch(new Request(origin+path,{method:fields?'POST':'GET',headers:{Cookie:'cb_csrf='+c.csrf+(c.session?'; cb_session='+c.session:''),Origin:origin,'Sec-Purpose':'prefetch','CF-Connecting-IP':c.csrf.slice(0,8),...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf:c.csrf})}:{})}),{DB,FILES:{}},{waitUntil(){}});
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
try{
 for(const f of readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('migrations/'+f,'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2); UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','points_enabled'); UPDATE boards SET reply_enabled=1,comments_enabled=1,list_level=0,read_level=0,write_level=1,comment_level=1 WHERE slug='free'");
 const admin=client(1),member=client(2),guest=client(0),board=sql.prepare("SELECT id FROM boards WHERE slug='free'").get().id,write='/board/free/write';
 const add=sql.prepare('INSERT INTO posts(board_id,author_id,title,body,parent_post_id) VALUES(?,?,?,?,?) RETURNING id');
 const parent=add.get(board,2,'Existing parent','Parent body',null).id,child=add.get(board,2,'Existing reply','Preserved reply body',parent).id;
 const old='/board/free/post/'+child,root='/board/free/post/'+parent;
 for(const c of [guest,member,admin]){
  check('legacy reply form denied '+(c===guest?'guest':c===member?'member':'admin'),(await req(write+'?reply_to='+parent,c)).status===403);
  check('direct creation denied '+(c===guest?'guest':c===member?'member':'admin'),(await req(write,c,{title:'Forbidden reply',body:'No reply',reply_to:String(parent)})).status===400);
 }
 check('reply draft load denied',(await req('/board/free/drafts?op=list&reply_to='+parent,member)).status===403);
 check('reply draft save denied',(await req('/board/free/drafts',member,{op:'save',reply_to:String(parent)})).status===403);
 check('ordinary draft list works',(await req('/board/free/drafts?op=list&reply_to=0',member)).status===200);
 const policy=await req('/admin/board-policy/'+board,admin);
 check('individual reply option removed',policy.status===200&&!policy.body.includes('name="reply_enabled"'));
 const batch=await req('/admin/board-policy',admin);
 check('batch reply option removed',batch.status===200&&!batch.body.includes('name="reply_enabled"'));
 const values={body_min:'1',body_max:'20000',write_template:'',edit_comment_limit:'0',delete_comment_limit:'0',search_enabled:'1',gallery_preview:'0',reply_enabled:'1',extra_label_1:'',extra_label_2:''};
 check('ordinary admin policy saves',(await req('/admin/board-policy/'+board,admin,values)).status===303);
 check('existing reply flag cannot enable creation',(await req(write,member,{title:'Forbidden',body:'No',reply_to:String(parent)})).status===400);
 check('legacy reply rows still readable',(await req(old,guest)).body.includes('Preserved reply body'));
 check('post reply controls absent',!(await req(root,member)).body.includes('reply_to=')&&!(await req(old,member)).body.includes('class="post-replies"'));
 check('ordinary write form available',(await req(write,member)).status===200);
 const post=await req(write,member,{title:'Ordinary post',body:'Ordinary body'});
 check('ordinary post creation succeeds',post.status===303);
 const id=Number(post.location.split('/').at(-1));
 check('ordinary post parent null',sql.prepare('SELECT parent_post_id FROM posts WHERE id=?').get(id).parent_post_id===null);
 check('ordinary comment succeeds',(await req(post.location+'/comment',member,{body:'Normal comment'})).status===303);
 const comment=sql.prepare('SELECT id FROM comments WHERE post_id=?').get(id).id;
 for(const c of [guest,member,admin])check('comment reply creation denied',(await req(post.location+'/comment',c,{body:'Nested comment',parent_id:String(comment)})).status===400);
 const historicComment=sql.prepare('INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(?,?,?,?) RETURNING id').get(id,2,'Preserved nested comment',comment).id;
 const discussion=await req(post.location,member);
 check('historical comment visible without reply form',discussion.status===200&&discussion.body.includes('Preserved nested comment')&&!discussion.body.includes('name="parent_id"')&&!discussion.body.includes('답글 작성'));
 check('historical comment relation unchanged',sql.prepare('SELECT parent_id FROM comments WHERE id=?').get(historicComment).parent_id===comment);
 check('no new nested comments',sql.prepare('SELECT COUNT(*) n FROM comments WHERE parent_id IS NOT NULL').get().n===1);
 check('recent posts and comments remain available',(await req('/latest',guest)).status===200&&(await req('/latest-comments',guest)).status===200);
 check('existing reply relation unchanged',sql.prepare('SELECT parent_post_id FROM posts WHERE id=?').get(child).parent_post_id===parent);
 check('no new reply records',sql.prepare('SELECT COUNT(*) n FROM posts WHERE parent_post_id IS NOT NULL').get().n===1);
 check('foreign keys intact',sql.prepare('PRAGMA foreign_key_check').all().length===0);
 console.log('Post reply removal E2E '+checks+' passed');
}finally{sql.close()}
