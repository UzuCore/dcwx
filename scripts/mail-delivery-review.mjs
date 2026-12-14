// Disposable verified production snapshot only. No external provider calls.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {checkCurrentSchema} from './legacy-import.mjs';
const root=process.env.CB_MAIL_ROOT||'';
assert.match(root,/CloudBoard-mail-v51-[a-f0-9]{32}$/);
const {db}=restoreTrustedDump(join(root,'review.sql'));
const sha=s=>createHash('sha256').update(s).digest('hex'),quote=s=>'"'+s.replaceAll('"','""')+'"';
const req=createRequire(import.meta.url),wr=createRequire(req.resolve('wrangler/package.json')),{build}=wr('esbuild');
let checks=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
try{
 checkCurrentSchema(db,'0051_guest_writing.sql');
 const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);
 const selects=tables.map(t=>'SELECT '+db.prepare('PRAGMA table_info('+quote(t)+')').all().map(c=>quote(c.name)).join(',')+' FROM '+quote(t));
 const fingerprints=()=>selects.map(q=>sha(JSON.stringify(db.prepare(q).all())));
 const before=fingerprints();
 db.exec(readFileSync(new URL('../migrations/0052_mail_announcement_delivery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0053_signup_email.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0054_compose_uploads.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0055_compose_upload_expiry.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0056_profile_photo_recovery.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0057_gallery_thumbnails.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0058_legacy_live_post_moves.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0059_legacy_live_post_returns.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0060_post_privacy_edit.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0061_bulk_post_move.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0063_chronological_covering_index.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0064_online_presence.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('../migrations/0065_board_counts_nickname.sql',import.meta.url),'utf8'));
 checkCurrentSchema(db);verifyDatabase(db);assert.deepEqual(fingerprints(),before);
 check('all '+tables.length+' existing tables unchanged by migration',true);
 // Changes below are to the in-memory copy only.
 db.exec("PRAGMA foreign_keys=ON; DELETE FROM mail_subscriptions; DELETE FROM rate_limits; UPDATE settings SET value='0' WHERE key='visit_stats_enabled'; UPDATE mail_usage SET day_start=0,month_start=0,day_attempts=0,month_attempts=0");
 const admin=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 LIMIT 1").get().id;
 const member=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES('qa_mail_delivery','qa-mail-delivery@invalid.test','QA mail fixture','!fixture','member',2,unixepoch()) RETURNING id").get().id;
 db.prepare('INSERT INTO mail_subscriptions(user_id) VALUES(?)').run(member);
 const csrf='a'.repeat(64),guest='cb_csrf='+csrf;
 const session=id=>{const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(sha(t),id);return guest+'; cb_session='+t};
 const ac=session(admin),mc=session(member),messages=[];
 function prepared(sql,args=[]){const run=()=>db.prepare(sql).all(...args);return {sql,args,bind(...a){return prepared(sql,a)},async all(){return {results:run(),success:true}},async first(){return run()[0]??null},async run(){return {results:run(),success:true,meta:{changes:0}}}}}
 const DB={prepare:prepared,async batch(stmts){return stmts.map(s=>({results:db.prepare(s.sql).all(...s.args),success:true,meta:{changes:0}}))}};
 const env={DB,FILES:{},MAIL_PROVIDER:'binding',EMAIL_FROM:'fixture@invalid.test',MAIL_ANNOUNCEMENTS_ENABLED:'1',MAIL_PUBLIC_ORIGIN:'https://fixture.invalid',EMAIL:{async send(message){assert.equal(message.to,'qa-mail-delivery@invalid.test');messages.push(message)}}};
 const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
 const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
 async function request(path,cookie=guest,fields,overrides={}){
  const pending=[];
  const r=await worker.fetch(new Request('https://fixture.invalid'+path,{method:fields?'POST':'GET',headers:{Cookie:cookie,Origin:'https://fixture.invalid',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf})}:{})}),{...env,...overrides},{waitUntil(p){pending.push(p)}});
  const body=await r.text();await Promise.all(pending);return {status:r.status,body,location:r.headers.get('location'),cache:r.headers.get('cache-control'),referrer:r.headers.get('referrer-policy')};
 }
 const rootPath='/admin/mail-announcements',created=await request(rootPath,ac,{subject:'QA notice',body:'Plain <text>'});
 check('admin plan creation',created.status===303&&!!created.location);
 const plan=created.location;
 check('draft send rejected',(await request(plan+'/send',ac,{revision:'0',processed:'0',confirm:'1'})).status===409&&messages.length===0);
 check('review records current audience',(await request(plan+'/review',ac,{revision:'0',confirm:'1'})).status===303);
 const detail=await request(plan,ac);
 check('enabled plan displays send control but no address',detail.status===200&&detail.body.includes(plan+'/send')&&!detail.body.includes('qa-mail-delivery@invalid.test'));
 check('nonadmin cannot dispatch',(await request(plan+'/send',mc,{revision:'1',processed:'0',confirm:'1'})).status===403);
 check('disabled or wrong origin cannot dispatch',(await request(plan+'/send',ac,{revision:'1',processed:'0',confirm:'1'},{MAIL_ANNOUNCEMENTS_ENABLED:'0'})).status===409&&(await request(plan+'/send',ac,{revision:'1',processed:'0',confirm:'1'},{MAIL_PUBLIC_ORIGIN:'https://other.invalid'})).status===409);
 check('explicit confirmation required',(await request(plan+'/send',ac,{revision:'1',processed:'0'})).status===400&&messages.length===0);
 check('actual route calls only synthetic binding once',(await request(plan+'/send',ac,{revision:'1',processed:'0',confirm:'1'})).status===303&&messages.length===1);
 check('duplicate request rejected',(await request(plan+'/send',ac,{revision:'1',processed:'0',confirm:'1'})).status===409&&messages.length===1);
 check('history and plan lock visible',(await request(plan,ac)).body.includes('제공자 접수')&&(await request(plan+'/reopen',ac,{revision:'1',confirm:'1'})).status===409);
 const raw=messages[0].text.match(/token=([a-f0-9]{64})$/)?.[1];assert.ok(raw);
 const unsub='/mail/unsubscribe',get=await request(unsub+'?token='+raw);
 check('public GET confirmation does not revoke',get.status===200&&get.referrer==='origin'&&get.cache.includes('no-store')&&!!db.prepare('SELECT 1 FROM mail_subscriptions WHERE user_id=?').get(member));
 check('public POST revokes only the intended consent',(await request(unsub,guest,{token:raw})).status===200&&!db.prepare('SELECT 1 FROM mail_subscriptions WHERE user_id=?').get(member));
 db.prepare('INSERT INTO mail_subscriptions(user_id) VALUES(?)').run(member);
 check('old link cannot revoke renewed consent',(await request(unsub,guest,{token:raw})).status===200&&!!db.prepare('SELECT 1 FROM mail_subscriptions WHERE user_id=?').get(member));
 check('attempt count and usage agree',db.prepare("SELECT COUNT(*) n FROM mail_announcement_deliveries WHERE state='accepted'").get().n===1&&db.prepare('SELECT day_attempts n FROM mail_usage').get().n===1);
 verifyDatabase(db);check('database integrity',true);
 console.log('Mail delivery snapshot review '+checks+' passed');
}finally{db.close()}
