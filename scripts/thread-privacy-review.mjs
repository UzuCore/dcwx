// Local-only review of the upgrade using a verified production backup.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
const root=process.env.CB_THREAD_ROOT||'';
assert.match(root,/CloudBoard-thread-v46-[a-f0-9]{32}$/);
const {db}=restoreTrustedDump(join(root,'review.sql'));
const req=createRequire(import.meta.url),wr=createRequire(req.resolve('wrangler/package.json'));
const {build}=wr('esbuild');
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
let checks=0,gets=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
function prepared(sql,args=[]){const run=()=>db.prepare(sql).all(...args);return {sql,args,bind(...a){return prepared(sql,a)},async all(){return {results:run(),success:true}},async first(){return run()[0]??null},async run(){return {results:run(),success:true,meta:{changes:0}}}}}
const DB={prepare:prepared,async batch(stmts){return stmts.map(s=>({results:db.prepare(s.sql).all(...s.args),success:true,meta:{changes:0}}))}};
const csrf='a'.repeat(64),guest='cb_csrf='+csrf;
const session=id=>{const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(createHash('sha256').update(t).digest('hex'),id);return guest+'; cb_session='+t};
const objects=new Map(),FILES={async get(key){gets++;const bytes=objects.get(key);return bytes===undefined?null:{size:bytes,body:new ReadableStream({start(c){c.enqueue(new Uint8Array(bytes));c.close()}})}}};
async function request(path,cookie=guest,fields){
 const r=await worker.fetch(new Request('https://fixture.invalid'+path,{method:fields?'POST':'GET',headers:{Cookie:cookie,Origin:'https://fixture.invalid',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf})}:{})}),{DB,FILES},{waitUntil(){}});
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
try{
 checkCurrentSchema(db,'0048_legacy_service_files.sql');
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);
 const selects=tables.map(t=>'SELECT '+db.prepare('PRAGMA table_info('+quote(t)+')').all().map(c=>quote(c.name)).join(',')+' FROM '+quote(t));
 const fingerprint=()=>selects.map(q=>createHash('sha256').update(JSON.stringify(db.prepare(q).all())).digest('hex'));
 const before=fingerprint();
 const originalSecret=db.prepare("SELECT count(*) n FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='comment' AND r.original_secret=1").get().n;
 db.exec(readFileSync(new URL('../migrations/0049_thread_privacy.sql',import.meta.url),'utf8'));
 checkCurrentSchema(db);verifyDatabase(db);
 check('all existing columns and records unchanged',JSON.stringify(fingerprint())===JSON.stringify(before));
 check('original secret comment flags restored',db.prepare('SELECT count(*) n FROM comments WHERE secret=1').get().n===originalSecret);
 db.exec("UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','download_counts_enabled','points_enabled');UPDATE settings SET value='1' WHERE key='notifications_enabled';UPDATE boards SET reply_enabled=1 WHERE slug='patch'");
 const create=(name)=>db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES(?,?,?,'!fixture','member',2,unixepoch()) RETURNING id").get(name,name+'@invalid.test',name).id;
 const a=create('qa_thread_owner'),b=create('qa_thread_writer'),c=create('qa_thread_other'),owner=session(a),writer=session(b),other=session(c),admin=session(1);
 const patch=db.prepare("SELECT id FROM boards WHERE slug='patch'").get().id;
 const write='/board/patch/write';
 const post=await request(write,owner,{title:'QA thread privacy public',body:'QA root text',secret:'0'});
 check('post created',post.status===303);const path=post.location,pid=Number(path.split('/').at(-1));
 check('public write has secret comment checkbox',(await request(path,writer)).body.includes('name="secret"'));
 const privateText='QA confidential comment body';
 check('private comment created',(await request(path+'/comment',writer,{body:privateText,secret:'1'})).status===303);
 const id=db.prepare('SELECT id FROM comments WHERE post_id=? ORDER BY id DESC LIMIT 1').get(pid).id;
 for(const [name,cookie,allowed] of [['guest',guest,false],['unrelated',other,false],['owner',owner,true],['comment author',writer,true],['administrator',admin,true]]){
  const r=await request(path,cookie);check('private comment visibility '+name,r.status===200&&r.body.includes(privateText)===allowed);
 }
 check('direct pagination hides private comment',!(await request(path+'?comments_after='+(id-1)+'#comment-'+id,other)).body.includes(privateText));
 check('other edit denied',(await request(path+'/comment/'+id+'/edit',other)).status===403);
 check('private author edit allowed',(await request(path+'/comment/'+id+'/edit',writer)).status===200);
 check('guest recent comments does not link private comment',!(await request('/latest-comments')).body.includes('#comment-'+id+'"'));
 check('other private reply guessed ID denied',(await request(path+'/comment',other,{body:'QA unauthorized',secret:'1',parent_id:String(id)})).status===409);
 check('public reply to private comment denied',(await request(path+'/comment',owner,{body:'QA public leak',secret:'0',parent_id:String(id)})).status===409);
 check('private reply created',(await request(path+'/comment',owner,{body:'QA private answer',secret:'1',parent_id:String(id)})).status===303);
 const child=db.prepare('SELECT id FROM comments WHERE post_id=? ORDER BY id DESC LIMIT 1').get(pid).id;
 check('third-level private reply created',(await request(path+'/comment',writer,{body:'QA private third level',secret:'1',parent_id:String(child)})).status===303);
 check('private chain visible only to participants',(await request(path,owner)).body.includes('QA private third level')&&!(await request(path,other)).body.includes('QA private third level'));
 check('private notification recipient sees link',(await request('/account/notifications',owner)).body.includes('QA thread privacy public'));
 check('other has no private notification',!(await request('/account/notifications',other)).body.includes('QA thread privacy public'));
 const reply=await request(write,writer,{title:'QA post reply',body:'QA reply text',reply_to:String(pid)});
 check('post reply created',reply.status===303);const rid=reply.location.split('/').at(-1);
 const nested=await request(write,other,{title:'QA nested post reply',body:'QA nested reply text',reply_to:rid});
 check('nested post reply created',nested.status===303);
 check('reply shows parent and child',(await request(reply.location)).body.includes('href="'+path+'"')&&(await request(reply.location)).body.includes('href="'+nested.location+'"'));
 check('nested reply links immediate parent',(await request(nested.location)).body.includes('href="'+reply.location+'"'));
 check('connected root privacy cannot change',(await request(path+'/edit',owner,{title:'QA thread privacy public',body:'QA root text',secret:'1',privacy_previous:'0'})).status===409);
 const independent=await request(write,owner,{title:'QA independent privacy',body:'QA unique privacy marker',secret:'0'});
 check('independent post created',independent.status===303);const ip=independent.location,ipId=Number(ip.split('/').at(-1));
 const aid=db.prepare("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state) VALUES(?,?,'files/thread-fixture','qa.txt',5,'active') RETURNING id").get(ipId,a).id;
 objects.set('files/thread-fixture',5);const file=ip+'/attachments/'+aid;
 check('public file available',(await request(file)).status===200);
 const change={title:'QA independent privacy',body:'QA unique privacy marker',secret:'1',privacy_previous:'0'};
 check('owner can change privacy',(await request(ip+'/edit',owner,change)).status===303);
 check('guest detail and attachment become inaccessible',(await request(ip)).status===404&&(gets=0,(await request(file)).status===404&&gets===0));
 check('private post absent from RSS and search',!(await request('/rss')).body.includes('QA independent privacy')&&!(await request('/search?q=QA%20independent%20privacy')).body.includes('href="'+ip+'"'));
 check('stale privacy form rejected',(await request(ip+'/edit',owner,change)).status===409);
 check('owner restores public visibility',(await request(ip+'/edit',owner,{...change,secret:'0',privacy_previous:'1'})).status===303);
 check('public detail and file restored',(await request(ip)).status===200&&(await request(file)).status===200);
 check('owner can privatize again',(await request(ip+'/edit',owner,change)).status===303);
 check('admin private contribution created',(await request(ip+'/comment',admin,{body:'QA third party contribution'})).status===303);
 check('cannot disclose other authors private contribution',(await request(ip+'/edit',owner,{...change,secret:'0',privacy_previous:'1'})).status===409);
 verifyDatabase(db);check('fixture backup invariants and FK check',db.prepare('PRAGMA foreign_key_check').all().length===0);
 console.log(JSON.stringify({checks,previousTables:tables.length,originalSecret,foreignKeys:0}));
}finally{db.close()}
