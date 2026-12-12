import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {mailbox,mailMode,mailLimits,mailUsageSql,reserveMailSql,subscribeSql,subscriptionSql,sendAccountMail} from '../src/mail.ts';
import {issueEmailChallenge} from '../src/identity.ts';
import {issuePasswordReset} from '../src/password-reset.ts';
import {digest} from '../src/security.ts';
function fixture(before='9999'){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')&&f<before).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2),(3,'verified','verified@invalid.test','Verified','fixture','member',2),(4,'other','other@invalid.test','Other','fixture','member',2); UPDATE users SET email_verified_at=unixepoch() WHERE id=3;UPDATE settings SET value='1' WHERE key='password_reset_enabled'");
 const db={prepare(query:string){return {bind(...args:any[]){return {first:async()=>sql.prepare(query).get(...args)??null,run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}} as unknown as D1Database;
 return {sql,db};
}
const cfg={MAIL_PROVIDER:'resend',EMAIL_FROM:'mail@invalid.test',RESEND_API_KEY:'re_fixture_test_only'};
const fake=(body:unknown,status=200)=>(async()=>new Response(JSON.stringify(body),{status})) as typeof fetch;
const usage=(sql:DatabaseSync)=>({...sql.prepare(mailUsageSql).get()});
const count=(sql:DatabaseSync,table:string)=>sql.prepare('SELECT COUNT(*) AS n FROM '+table).get()!.n;
const member={id:2,email:'member@invalid.test'};
test('mail adapter configuration is explicit, bounded and fail-closed',()=>{
 assert.equal(mailMode({}),'off');assert.equal(mailMode(cfg),'resend');
 assert.deepEqual(mailLimits(cfg),{daily:20,monthly:300});
 for(const mail of ['a@x.test','name+tag@sub.example.test',"o'neil@example.test"])assert.equal(mailbox(mail),true,mail);
 for(const mail of ['A <a@x.test>','a@x.test,b@y.test','a\r\n@x.test','a@@x.test','a@-x.test','.a@x.test','a..b@x.test','a@[1.2.3.4]','a@x..test','한글@x.test','a"b@x.test'])assert.equal(mailbox(mail),false,mail);
 for(const override of [{MAIL_DAILY_LIMIT:'101'},{MAIL_MONTHLY_LIMIT:'1001'},{MAIL_DAILY_LIMIT:'2',MAIL_MONTHLY_LIMIT:'1'},{MAIL_DAILY_LIMIT:'01'},{MAIL_DAILY_LIMIT:'0'},{MAIL_MONTHLY_LIMIT:'NaN'},{EMAIL_FROM:'bad'},{RESEND_API_KEY:'wrong'},{MAIL_PROVIDER:'other'}])assert.equal(mailMode({...cfg,...override}),'invalid');
 assert.equal(mailMode({...cfg,MAIL_PROVIDER:'off'}),'off');
 assert.equal(mailMode({...cfg,RESEND_API_KEY:undefined,EMAIL:{async send(){}}}),'invalid');
 assert.equal(mailMode({EMAIL_FROM:'a@x.test',EMAIL:{async send(){}}}),'binding');
});
test('Resend mock receives only the fixed account message, one registered address and hashed idempotency key',async()=>{
 const {sql,db}=fixture();let sent=0,hash='';
 const fetcher=(async(url,init)=>{
  sent++;assert.equal(url,'https://api.resend.com/emails');assert.equal(init?.method,'POST');assert.equal(init?.redirect,'manual');assert.ok(init?.signal);
  const h=new Headers(init?.headers);assert.equal(h.get('Authorization'),'Bearer '+cfg.RESEND_API_KEY);
  const body=JSON.parse(String(init?.body));assert.deepEqual(Object.keys(body).sort(),['from','subject','text','to']);assert.deepEqual(body.to,[member.email]);assert.equal(body.from,cfg.EMAIL_FROM);
  const code=body.text.match(/[a-f0-9]{64}/)[0];hash=await digest(code);assert.equal(h.get('Idempotency-Key'),'cloudboard/verification/'+hash);
  assert.equal(sql.prepare('SELECT token_hash FROM email_challenges WHERE user_id=2').get()!.token_hash,hash);
  assert.equal(usage(sql).day_attempts,1);
  return new Response(JSON.stringify({id:'fixture-message'}));
 }) as typeof fetch;
 assert.equal(await issueEmailChallenge(cfg,db,member,fetcher),true);assert.equal(sent,1);
 assert.deepEqual(usage(sql),{day_attempts:1,month_attempts:1});
 assert.equal(await issueEmailChallenge(cfg,db,{...member,email:'other@invalid.test'},fetcher),false);assert.equal(sent,1);sql.close();
});
test('provider failure, malformed response and oversize payload are counted and remove only the current code; no fallback',async()=>{
 const {sql,db}=fixture();let fallback=0;
 const config={...cfg,EMAIL:{async send(){fallback++;}}};
 for(const provider of [fake({error:'fixture'},429),fake({id:7}),fake({id:'x'.repeat(8192)}),(async()=>{throw Error('mock timeout');}) as typeof fetch]){
  assert.equal(await issueEmailChallenge(config,db,member,provider),false);assert.equal(count(sql,'email_challenges'),0);
 }
 assert.equal(fallback,0);assert.deepEqual(usage(sql),{day_attempts:4,month_attempts:4});sql.close();
});
test('shared budget covers both account operations and concurrent requests never exceed the configured cap',async()=>{
 const {sql,db}=fixture();let sent=0;
 const provider=(async()=>{sent++;return new Response('{"id":"fixture"}');}) as typeof fetch;
 const config={...cfg,MAIL_DAILY_LIMIT:'2',MAIL_MONTHLY_LIMIT:'3'};
 await issuePasswordReset(config,db,'admin@invalid.test',provider);await issuePasswordReset(config,db,member.email,provider);assert.equal(sent,0);
 assert.equal(await issueEmailChallenge(config,db,member,provider),true);
 await issuePasswordReset(config,db,'verified@invalid.test',provider);assert.equal(sent,2);assert.equal(count(sql,'password_resets'),1);
 assert.equal(await issueEmailChallenge(config,db,member,provider),false);assert.equal(count(sql,'email_challenges'),0);assert.equal(sent,2);
 await issuePasswordReset(config,db,'verified@invalid.test',provider);assert.equal(count(sql,'password_resets'),0);assert.equal(sent,2);
 // Simulate a new day in the same accounting month.
 sql.exec('UPDATE mail_usage SET day_start=0');
 const results=await Promise.all([issueEmailChallenge(config,db,member,provider),issueEmailChallenge(config,db,{id:4,email:'other@invalid.test'},provider)]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(sent,3);assert.deepEqual(usage(sql),{day_attempts:1,month_attempts:3});
 sql.exec('UPDATE mail_usage SET day_start=0,month_start=0');
 assert.equal(await issueEmailChallenge(config,db,member,provider),true);assert.deepEqual(usage(sql),{day_attempts:1,month_attempts:1});sql.close();
});
test('reservation rechecks the exact live code, recipient, active member and reset policy before calling provider',async()=>{
 const {sql,db}=fixture();let sent=0;const provider=(async()=>{sent++;return new Response('{"id":"fixture"}');}) as typeof fetch;
 const code='a'.repeat(64),hash=await digest(code);
 const insert=sql.prepare('INSERT INTO email_challenges(user_id,email,token_hash,expires_at) VALUES(2,?,?,unixepoch()+900)');insert.run(member.email,hash);
 assert.equal(await sendAccountMail(cfg,db,'verification',2,'other@invalid.test',code,provider),false);
 assert.equal(await sendAccountMail(cfg,db,'verification',2,member.email,'b'.repeat(64),provider),false);
 sql.exec('UPDATE email_challenges SET expires_at=unixepoch()-1');assert.equal(await sendAccountMail(cfg,db,'verification',2,member.email,code,provider),false);
 sql.exec('UPDATE email_challenges SET expires_at=unixepoch()+900;UPDATE users SET active=0 WHERE id=2');assert.equal(await sendAccountMail(cfg,db,'verification',2,member.email,code,provider),false);
 sql.prepare('INSERT INTO password_resets(user_id,email,token_hash,expires_at) VALUES(3,?,?,unixepoch()+900)').run('verified@invalid.test',hash);
 sql.exec("UPDATE settings SET value='0' WHERE key='password_reset_enabled'");
 assert.equal(await sendAccountMail(cfg,db,'reset',3,'verified@invalid.test',code,provider),false);
 assert.equal(sent,0);assert.deepEqual(usage(sql),{day_attempts:0,month_attempts:0});sql.close();
});
test('announcement consent defaults off, requires verified active ordinary member and is revoked by identity changes',()=>{
 const {sql}=fixture();const sub=sql.prepare(subscribeSql);
 assert.equal(count(sql,'mail_subscriptions'),0);
 for(const u of [1,2,4,999])assert.equal(sub.get(u),undefined);
 assert.ok(sub.get(3));const before=sql.prepare(subscriptionSql).get(3)!.consent_at;assert.ok(before);assert.equal(sub.get(3),undefined);assert.equal(sql.prepare(subscriptionSql).get(3)!.consent_at,before);
 assert.throws(()=>sql.exec('UPDATE mail_subscriptions SET consent_at=consent_at+1'),/mail_subscription_immutable/);
 sql.exec("UPDATE users SET email='changed@invalid.test' WHERE id=3");assert.equal(count(sql,'mail_subscriptions'),0);assert.equal(sub.get(3),undefined);
 sql.exec('UPDATE users SET email_verified_at=unixepoch() WHERE id=3');assert.ok(sub.get(3));sql.exec('UPDATE users SET active=0 WHERE id=3;UPDATE users SET active=1 WHERE id=3');
 assert.equal(count(sql,'mail_subscriptions'),0);assert.ok(sub.get(3));sql.exec('DELETE FROM mail_subscriptions WHERE user_id=3');assert.equal(count(sql,'mail_subscriptions'),0);sql.close();
});
test('mail migration adds only bounded aggregate usage and opt-in records, never changes existing users',()=>{
 const {sql}=fixture('0027'),before=sql.prepare('SELECT * FROM users ORDER BY id').all(),settings=sql.prepare('SELECT * FROM settings ORDER BY key').all();
 sql.exec(readFileSync(new URL('../migrations/0027_mail_controls.sql',import.meta.url),'utf8'));
 assert.deepEqual(sql.prepare('SELECT * FROM users ORDER BY id').all(),before);assert.deepEqual(sql.prepare('SELECT * FROM settings ORDER BY key').all(),settings);
 assert.deepEqual(usage(sql),{day_attempts:0,month_attempts:0});assert.equal(count(sql,'mail_subscriptions'),0);
 assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);sql.close();
});
