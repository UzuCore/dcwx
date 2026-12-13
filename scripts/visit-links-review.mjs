// Verify new features on a disposable, verified production snapshot only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
const root=process.env.CB_VISIT_LINK_ROOT||'';
assert.match(root,/CloudBoard-visit-links-v48-[a-f0-9]{32}$/);
const {db}=restoreTrustedDump(join(root,'review.sql'));
const req=createRequire(import.meta.url),wr=createRequire(req.resolve('wrangler/package.json'));
const {build}=wr('esbuild');
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
let checks=0,trips=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
function prepared(sql,args=[]){const run=()=>db.prepare(sql).all(...args);return {sql,args,bind(...a){return prepared(sql,a)},async all(){trips++;return {results:run(),success:true}},async first(){trips++;return run()[0]??null},async run(){trips++;return {results:run(),success:true,meta:{changes:0}}}}}
const DB={prepare:prepared,async batch(stmts){trips++;return stmts.map(s=>({results:db.prepare(s.sql).all(...s.args),success:true,meta:{changes:0}}))}};
const csrf='a'.repeat(64),guest='cb_csrf='+csrf;
const session=id=>{const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(createHash('sha256').update(t).digest('hex'),id);return guest+'; cb_session='+t};
async function request(path,cookie=guest,fields,headers={}){
 const pending=[];
 const r=await worker.fetch(new Request('https://fixture.invalid'+path,{method:fields?'POST':'GET',headers:{Cookie:cookie,Origin:'https://fixture.invalid',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...headers},...(fields?{body:new URLSearchParams({...fields,csrf})}:{})}),{DB,FILES:{}},{waitUntil(p){pending.push(p)}});
 const body=await r.text();await Promise.all(pending);
 return {status:r.status,body,location:r.headers.get('location'),referrer:r.headers.get('referrer-policy'),cache:r.headers.get('cache-control')};
}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
try{
 checkCurrentSchema(db,'0049_thread_privacy.sql');verifyDatabase(db);
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);
 const selectors=tables.map(t=>'SELECT '+db.prepare('PRAGMA table_info('+quote(t)+')').all().map(c=>quote(c.name)).join(',')+' FROM '+quote(t));
 const fingerprint=()=>selectors.map(q=>createHash('sha256').update(JSON.stringify(db.prepare(q).all())).digest('hex'));
 const before=fingerprint();
 const originalStats=db.prepare("SELECT value FROM settings WHERE key='visit_stats_enabled'").get().value;
 const linkMetadataCount=db.prepare("SELECT COUNT(*) n FROM legacy_complete_records r WHERE kind='post' AND EXISTS(SELECT 1 FROM json_each(r.metadata_json) WHERE key IN ('wr_link1','wr_link2','link1','link2','link_1','link_2'))").get().n;
 db.exec(readFileSync(new URL('../migrations/0050_visit_details_post_links.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0051_guest_writing.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0052_mail_announcement_delivery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0053_signup_email.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0054_compose_uploads.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0055_compose_upload_expiry.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0056_profile_photo_recovery.sql',import.meta.url),'utf8'));
 checkCurrentSchema(db);verifyDatabase(db);check('existing tables and original columns preserved',JSON.stringify(fingerprint())===JSON.stringify(before));
 db.exec("UPDATE settings SET value='0' WHERE key IN('post_views_enabled','download_counts_enabled','points_enabled');UPDATE settings SET value='1' WHERE key='visit_stats_enabled';DELETE FROM visit_buckets");
 const create=name=>db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES(?,?,?,'!fixture','member',2,unixepoch()) RETURNING id").get(name,name+'@invalid.test',name).id;
 const owner=session(create('qa_link_owner')),other=session(create('qa_link_other')),admin=session(1);
 const write='/board/patch/write',fields={title:'QA links',body:'QA link body',secret:'0',link_1:'https://example.invalid/first?a=1&b=2',link_2:'https://example.invalid/second'};
 const writePage=await request(write,owner);check('obsolete link fields removed',!writePage.body.includes('name="link_1"')&&!writePage.body.includes('name="link_2"'));
 const created=await request(write,owner,fields);check('ordinary post created ignoring obsolete fields',created.status===303);const path=created.location,id=Number(path.split('/').at(-1));
 const target1=path+'/link/1',target2=path+'/link/2',stored=()=>db.prepare('SELECT link_1,link_2,link_1_hits,link_2_hits FROM posts WHERE id=?').get(id);
 check('new post stores no related links',stored().link_1===''&&stored().link_2==='');
 db.prepare('UPDATE posts SET link_1=?,link_2=?,link_1_hits=4,link_2_hits=2 WHERE id=?').run(fields.link_1,fields.link_2,id);const historic=stored();
 check('historic links hidden',!(await request(path)).body.includes(fields.link_2));
 check('old redirect removed for all viewers',(await request(target1)).status===404&&(await request(target1,owner)).status===404&&(await request(target2,admin)).status===404&&(await request(target1,other)).status===404);
 const editPage=await request(path+'/edit',owner);check('edit fields removed',!editPage.body.includes('name="link_1"')&&!editPage.body.includes(fields.link_2));
 const edit={title:fields.title,body:fields.body,secret:'1',privacy_previous:'0',link_1:'javascript:alert(1)',link_2:fields.link_2};
 check('owner edits ordinary content ignoring obsolete fields',(await request(path+'/edit',owner,edit)).status===303);
 check('historic links and counts preserved',JSON.stringify(stored())===JSON.stringify(historic));
 check('delete still works',(await request(path+'/delete',owner,{})).status===303);
 // Start a fresh statistics interval so the fixture is independent of the snapshot.
 db.exec('DELETE FROM visit_buckets');
 const current=Math.floor(Date.now()/1000/300)*300;
 const a=await request('/',guest,undefined,{'User-Agent':'QA Windows Chrome/136.0 Edg/136.0'});
 check('activity page not in public navigation',!a.body.includes('href="/online"'));
 await request('/',owner,undefined,{'User-Agent':'QA Android Chrome/136.0'});
 await request('/',guest+'; cb_visit_bucket='+current,undefined,{'User-Agent':'QA Linux Firefox/138.0'});
 const row=db.prepare('SELECT guests,members,browser_edge,browser_chrome,browser_firefox,os_windows,os_android FROM visit_buckets WHERE bucket=?').get(current);
 check('coarse counters and cookie dedup',row.guests===1&&row.members===1&&row.browser_edge===1&&row.browser_chrome===1&&row.browser_firefox===0&&row.os_windows===1&&row.os_android===1);
 const online=await request('/online');check('public activity page labels approximation',online.status===200&&online.body.includes('현재 5분 구간 활동')&&online.body.includes('실시간 동시 접속자 또는 고유 인원 수가 아니며'));
 check('stats is still admin-only',(await request('/admin/stats',other)).status===403);
 const stats=await request('/admin/stats?days=30',admin);
 check('admin browser and OS details',stats.status===200&&stats.body.includes('브라우저별 활동')&&stats.body.includes('운영체제별 활동')&&stats.body.includes('Android')&&stats.body.includes('Edge'));
 check('raw user agent not returned',!stats.body.includes('QA Windows Chrome/136.0'));
 db.exec("UPDATE settings SET value='0' WHERE key='visit_stats_enabled'");
 check('disabled activity page is explicit',(await request('/online')).body.includes('방문 집계가 중지'));
 verifyDatabase(db);check('backup and FK invariants',db.prepare('PRAGMA foreign_key_check').all().length===0);
 console.log(JSON.stringify({checks,previousTables:tables.length,originalStats,linkMetadataCount,foreignKeys:0}));
}finally{db.close()}
