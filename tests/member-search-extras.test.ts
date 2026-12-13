import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {approvedTerm,popularSql,termAdminSql,recordSearchSql,previousSearch,popularMarkup,prunePopular,recordAndReadPopular} from '../src/popular-search.ts';
import {registrationPolicyInput,registrationPolicy,registrationFields,signupChoice,signupSql} from '../src/registration-policy.ts';
import {decodePhoto,photoPutSql,photoReadSql,historicalIconSql} from '../src/profile-photo.ts';
import {googlePicture,fetchGooglePhoto,tryGooglePhoto} from '../src/google-photo.ts';
import {profilePhoto} from './fixtures/profile-photo.mjs';
import {handoverSql} from '../scripts/admin-handover-sql.mjs';
import {adminSocialSessionSql,socialSessionSql} from '../src/social-login.ts';

function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'member','m@invalid.test','Member','fixture','member',2),(3,'other','o@invalid.test','Other','fixture','member',1)");
 const binding={prepare:(query:string)=>({bind:(...args:any[])=>({first:async()=>db.prepare(query).get(...args)??null,all:async()=>({results:db.prepare(query).all(...args)}),run:async()=>({meta:{changes:Number(db.prepare(query).run(...args).changes)}})})})} as unknown as D1Database;
 return {db,binding};
}
test('popular terms accept a restricted catalog, no unknown queries, and honor on/off, current state, dedup and daily cap',()=>{
 const {db}=fixture();
 assert.equal(approvedTerm('  CAMPING  Gear '),'camping gear');assert.equal(approvedTerm('캠핑 용품'),'캠핑 용품');
 for(const raw of ['x','12345','name@example.test','1234567 test','<script>','a\nB','a'.repeat(41)])assert.equal(approvedTerm(raw),null);
 db.exec("INSERT INTO search_terms(term) VALUES('camping gear'),('캠핑 용품')");
 const write=db.prepare(recordSearchSql),day=20000,hit=(term:string,prev=0,d=day)=>write.get(d,d%30,term,prev,d,d);
 assert.equal(hit('camping gear'),undefined);
 db.exec("UPDATE settings SET value='1' WHERE key='popular_search_enabled'");
 assert.equal(hit('not registered'),undefined);assert.equal(hit('camping gear')!.term_id,1);
 assert.equal(previousSearch('1.2',600),1);assert.equal(previousSearch('1.2',900),0);
 assert.equal(hit('camping gear',1),undefined);
 assert.equal(hit('camping gear')!.term_id,1);assert.equal(hit('캠핑 용품')!.term_id,2);
 assert.deepEqual(db.prepare(popularSql).all(day-6,day).map(x=>x.hits),[2,1]);
 assert.match(popularMarkup(db.prepare(popularSql).all(day-6,day) as any),/camping gear/);
 db.exec("UPDATE search_terms SET enabled=0 WHERE id=1");
 assert.equal(hit('camping gear'),undefined);assert.deepEqual(db.prepare(popularSql).all(day-6,day).map(x=>x.id),[2]);
 db.prepare('UPDATE search_daily_quota SET hits=1000 WHERE id=1').run();
 assert.equal(hit('캠핑 용품'),undefined);
 assert.equal(hit('캠핑 용품',0,day+1)!.term_id,2);
 assert.equal(db.prepare('SELECT hits FROM search_daily_quota').get()!.hits,1);
 assert.equal(hit('캠핑 용품',0,day),undefined);db.close();
});
test('popular search uses 30 fixed slots per approved term even without cron, and prunes old slots in bounded batches',async()=>{
 const {db,binding}=fixture();
 db.exec("INSERT INTO search_terms(term) VALUES('camping');UPDATE settings SET value='1' WHERE key='popular_search_enabled'");
 const write=db.prepare(recordSearchSql);
 for(let day=100;day<200;day++)assert.equal(write.get(day,day%30,'camping',0,day,day)!.term_id,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM search_term_hits').get()!.n,30);
 assert.equal(db.prepare(popularSql).get(193,199)!.hits,7);
 assert.equal(db.prepare(termAdminSql).get(193,199)!.hits,7);
 await prunePopular(binding,220*86400);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM search_term_hits').get()!.n,9);
 db.close();
});
test('approved popular hit and refreshed rank share one atomic transport without changing dedup or disabled policy',async()=>{
 const {db}=fixture(),ts=20000*86400;
 try{
  db.exec("INSERT INTO search_terms(term) VALUES('camping'),('gear');UPDATE settings SET value='1' WHERE key='popular_search_enabled'");
  let calls=0;
  const fake={prepare(query:string){return {bind(...args:any[]){return {query,args}}}},async batch(stmts:any[]){calls++;db.exec('BEGIN');try{const out=stmts.map(s=>({results:db.prepare(s.query).all(...s.args)}));db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}} as unknown as D1Database;
  let r=await recordAndReadPopular(fake,'camping',0,ts);assert.equal(calls,1);assert.equal(r.hit?.term_id,1);assert.deepEqual(r.rows.map(x=>x.hits),[1]);
  r=await recordAndReadPopular(fake,'camping',1,ts);assert.equal(calls,2);assert.equal(r.hit,null);assert.deepEqual(r.rows.map(x=>x.hits),[1]);
  r=await recordAndReadPopular(fake,'unknown',0,ts);assert.equal(r.hit,null);assert.deepEqual(r.rows.map(x=>x.id),[1]);
  db.exec("UPDATE settings SET value='0' WHERE key='popular_search_enabled'");r=await recordAndReadPopular(fake,'gear',0,ts);assert.equal(r.hit,null);assert.equal(db.prepare('SELECT COUNT(*) n FROM search_term_hits').get()?.n,1);
 }finally{db.close()}
});
test('signup policy records immutable versioned agreement and explicit public profile choice; stale policies and disabled registration fail closed',async()=>{
 const {db,binding}=fixture(),ts=1800000000;
 assert.equal(registrationPolicyInput({notice:'',agreement_required:'1',profile_choice:'0'}),null);
 const p=registrationPolicyInput({notice:'<b>Notice</b>',agreement_required:'1',profile_choice:'1'})!;
 assert.throws(()=>db.prepare('INSERT INTO registration_policies(notice,agreement_required,profile_choice,created_by) VALUES(?,?,?,2)').run(p.notice,p.agreement_required,p.profile_choice),/registration_policy_invalid/);
 db.prepare('INSERT INTO registration_policies(notice,agreement_required,profile_choice,created_by) VALUES(?,?,?,1)').run(p.notice,p.agreement_required,p.profile_choice);
 db.exec("UPDATE settings SET value='1' WHERE key IN('registration','registration_policy_id')");
 const policy=await registrationPolicy(binding,'1');
 assert.ok(policy);assert.equal(signupChoice(policy,{signup_policy:'1'},ts),null);
 assert.equal(signupChoice(policy,{signup_policy:'0',signup_agree:'1'},ts),null);
 assert.match(registrationFields(policy),/&lt;b&gt;Notice&lt;\/b&gt;/);
 assert.match(registrationFields(policy),/name="signup_agree"/);
 const choice=signupChoice(policy,{signup_policy:'1',signup_agree:'1',signup_public:'1'},ts)!;
 assert.deepEqual(choice,{id:1,agreed:ts,public:1});
 const insert=db.prepare(signupSql);
 const user=insert.get('newmember','new@invalid.test','New','fixture',2,choice.id,choice.agreed,choice.public,'1')!;
 assert.equal(db.prepare('SELECT signup_policy_id FROM users WHERE id=?').get(user.id)!.signup_policy_id,1);
 assert.equal(db.prepare('SELECT profile_public FROM users WHERE id=?').get(user.id)!.profile_public,1);
 assert.equal(db.prepare('SELECT signup_policy_id FROM users WHERE id=2').get()!.signup_policy_id,null);
 assert.throws(()=>db.exec("UPDATE registration_policies SET notice='Changed' WHERE id=1"),/registration_policy_immutable/);
 assert.throws(()=>db.prepare('UPDATE users SET signup_agreed_at=NULL WHERE id=?').run(user.id),/signup_policy_immutable/);
 db.exec("UPDATE settings SET value='0' WHERE key='registration_policy_id'");
 assert.equal(insert.get('stale','stale@invalid.test','Stale','fixture',2,1,ts,0,'1'),undefined);
 assert.deepEqual(signupChoice(null,{},ts),{id:null,agreed:null,public:0});
 assert.equal(signupChoice(null,{signup_policy:'1'},ts),null);
 db.exec("UPDATE settings SET value='0' WHERE key='registration'");
 assert.equal(insert.get('disabled','disabled@invalid.test','Disabled','fixture',2,null,null,0,'0'),undefined);db.close();
});
test('profile photo rejects malformed/non-static or metadata-bearing files and validates canonical WebP size',()=>{
 const data=decodePhoto(profilePhoto)!;assert.ok(data);assert.equal(data.length,110);
 for(const raw of ['',profilePhoto.slice(0,-1),profilePhoto.replace(/.$/,'!'),'A'.repeat(43700),Buffer.from('<svg onload="x"/>').toString('base64')])assert.equal(decodePhoto(raw),null);
 const copy=Buffer.from(data);copy[26]=1;assert.equal(decodePhoto(copy.toString('base64')),null);
 const extra=Buffer.alloc(10);extra.write('EXIF',0);extra.writeUInt32LE(2,4);const metadata=Buffer.concat([Buffer.from(data),extra]);metadata.writeUInt32LE(metadata.length-8,4);
 assert.equal(decodePhoto(metadata.toString('base64')),null);
});
test('profile photos honor owner/public/active access, replace without quota growth and delete',()=>{
 const {db}=fixture(),data=decodePhoto(profilePhoto)!;
 const put=db.prepare(photoPutSql),read=db.prepare(photoReadSql);
 assert.equal(put.get(profilePhoto,data.length,2)!.user_id,2);
 assert.equal(read.get(2,0),undefined);assert.equal(read.get(2,3),undefined);assert.equal(read.get(2,2)!.bytes,data.length);
 db.exec('UPDATE users SET profile_public=1 WHERE id=2');
 assert.equal(read.get(2,0)!.data_base64,profilePhoto);
 assert.equal(put.get(profilePhoto,data.length,2)!.user_id,2);assert.equal(db.prepare('SELECT photo_count FROM profile_photo_quota').get()!.photo_count,1);
 db.exec('UPDATE profile_photo_quota SET photo_count=512');
 assert.throws(()=>put.get(profilePhoto,data.length,3),/profile_photo_denied/);
 assert.equal(put.get(profilePhoto,data.length,2)!.user_id,2);
 db.exec('UPDATE profile_photo_quota SET photo_count=1;UPDATE users SET active=0 WHERE id=2');
 assert.equal(read.get(2,2),undefined);assert.equal(read.get(2,0),undefined);assert.equal(put.get(profilePhoto,data.length,2),undefined);
 db.exec('DELETE FROM profile_photos WHERE user_id=2');assert.equal(db.prepare('SELECT photo_count FROM profile_photo_quota').get()!.photo_count,0);
 db.close();
});
test('Google photo fetch is fixed-host, bounded, and respects existing photo, deletion and identity',async()=>{
 const {db,binding}=fixture();
 const subject='a'.repeat(64),picture='https://lh3.googleusercontent.com/a/fixture=s96-c',identity={subjectHash:subject,picture};
 db.exec("UPDATE users SET email_verified_at=unixepoch() WHERE id=2");
 db.prepare('INSERT INTO social_accounts(user_id,subject_hash,client_hash) VALUES(2,?,?)').run(subject,'b'.repeat(64));
 const data=Buffer.from(profilePhoto,'base64');let calls=0;
 const mock=(async(url,init)=>{calls++;assert.equal(url,picture);assert.equal(init?.redirect,'manual');assert.equal(init?.method,'GET');assert.ok(!new Headers(init?.headers).has('Authorization'));return new Response(data,{headers:{'Content-Type':'image/webp'}})}) as typeof fetch;
 try{
  for(const bad of ['http://lh3.googleusercontent.com/a/x','https://lh3.googleusercontent.com.evil.invalid/a/x','https://lh3.googleusercontent.com@evil.invalid/a/x','https://lh3.googleusercontent.com/a/x?token=x','https://127.0.0.1/a/x'])assert.equal(googlePicture(bad),undefined);
  assert.equal(await fetchGooglePhoto(picture,(async()=>new Response(null,{status:302,headers:{Location:'https://evil.invalid/'}})) as typeof fetch),null);
  assert.equal(await fetchGooglePhoto(picture,(async()=>new Response(new Uint8Array(32769),{headers:{'Content-Type':'image/png'}})) as typeof fetch),null);
  assert.equal(await fetchGooglePhoto(picture,(async()=>new Response('<svg/>',{headers:{'Content-Type':'image/svg+xml'}})) as typeof fetch),null);
  assert.equal(await tryGooglePhoto(binding,3,identity,mock),false);assert.equal(calls,0);
  assert.equal(await tryGooglePhoto(binding,2,identity,mock),true);assert.equal(calls,1);
  assert.equal(db.prepare(photoReadSql).get(2,2)?.data_base64,profilePhoto);
  assert.equal(db.prepare(photoReadSql).get(2,3),undefined);
  db.exec('UPDATE users SET profile_public=1 WHERE id=2');
  assert.equal(db.prepare('SELECT kind FROM public_author_photos WHERE user_id=2').get()?.kind,1);
  assert.equal(await tryGooglePhoto(binding,2,identity,mock),false);assert.equal(calls,1);
  db.exec('UPDATE users SET profile_photo_auto_disabled=1 WHERE id=2;DELETE FROM profile_photos WHERE user_id=2');
  assert.equal(await tryGooglePhoto(binding,2,identity,mock),false);assert.equal(calls,1);
  assert.equal(db.prepare('SELECT photo_count FROM profile_photo_quota').get()?.photo_count,0);
 }finally{db.close()}
});
test('released historical public icons disappear after claim and full image restores only to verified owner',()=>{
 const {db}=fixture(),source='fixture-source',key='a'.repeat(64);
 try{
  // Seed only the historical release metadata in this synthetic fixture.
  // Original release prerequisites are covered by the legacy import reviews.
  db.exec("PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;INSERT INTO users(id,username,email,display_name,password_hash,role,level,active,profile_public,receive_messages,receive_notifications) VALUES(4,'legacy_0123456789abcdef0','archive-fixture@invalid.test','Archived','!legacy-archive-locked','member',1,0,0,0,0);UPDATE users SET email_verified_at=unixepoch() WHERE id=2");
  db.prepare("INSERT INTO legacy_import_batches(source,digest,group_id,actor_id,board_count,post_count,comment_count,archived_members) VALUES(?,?,1,1,1,1,0,1)").run(source,key);
  db.prepare("INSERT INTO legacy_archived_members(source,source_id,source_no,user_id,profile_json,state) VALUES(?,?,1,4,?,'identity_verification_required')").run(source,'old',JSON.stringify({source_id:'old',source_no:1,source_display_name:'Original nickname',state:'identity_verification_required'}));
  db.prepare('INSERT INTO legacy_live_releases(source,actor_id) VALUES(?,1)').run(source);
  db.prepare("INSERT INTO legacy_member_recovery_keys(source,source_id,email_key,state) VALUES(?,'old',?,'ready')").run(source,key);
  db.prepare('INSERT INTO legacy_profile_photos(user_id,data_base64,bytes,icon_base64,icon_bytes) VALUES(4,?,110,?,110)').run(profilePhoto,profilePhoto);
  assert.equal(db.prepare('SELECT kind FROM public_author_photos WHERE user_id=4').get()?.kind,2);
  assert.equal(db.prepare(historicalIconSql).get(4)?.data_base64,profilePhoto);
  assert.equal(db.prepare(photoReadSql).get(4,4),undefined);
  db.prepare("INSERT INTO legacy_content_claims(source,source_id,user_id,actor_id) VALUES(?,'old',2,1)").run(source);
  assert.equal(db.prepare(historicalIconSql).get(4),undefined);
  assert.equal(db.prepare(photoReadSql).get(2,2)?.data_base64,profilePhoto);
  assert.equal(db.prepare(photoReadSql).get(2,0),undefined);
  assert.equal(db.prepare('SELECT photo_count FROM profile_photo_quota').get()?.photo_count,1);
  // Test the actual offline handover against the complete schema. A wrong
  // provider identity must not demote the bootstrap admin or change ownership.
  const subject='b'.repeat(64),client='c'.repeat(64),emailHash='d'.repeat(64),ts=Number(db.prepare('SELECT unixepoch() n').get()!.n);
  db.prepare("INSERT INTO social_accounts(user_id,subject_hash,client_hash,created_at) VALUES(2,?,?,?)").run(subject,client,ts);
  db.prepare("INSERT INTO settings(key,value) VALUES('oauth_config_google','fixture-config') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,1,?),(?,2,?)").run('1'.repeat(64),ts+3600,'2'.repeat(64),ts+3600);
  const input={old_id:1,new_id:2,old_username:'admin',expected_username:'member',email:'m@invalid.test',new_username:'original_member',nickname:'Original nickname',public_profile:1,source,source_id:'old',subject_hash:subject,client_hash:client,admin_email_hash:emailHash,linked_at:ts,config_revision:'fixture-config'};
  db.exec('SAVEPOINT wrong_binding');
  assert.throws(()=>db.exec(handoverSql({...input,subject_hash:'e'.repeat(64)})),/handover_precondition_changed/);
  db.exec('ROLLBACK TO wrong_binding;RELEASE wrong_binding');
  assert.equal(db.prepare('SELECT role FROM users WHERE id=1').get()?.role,'admin');
  assert.equal(db.prepare('SELECT role FROM users WHERE id=2').get()?.role,'member');
  db.exec(handoverSql(input));
  assert.deepEqual({...db.prepare('SELECT username,display_name,role,level,active,profile_public FROM users WHERE id=2').get()},{username:'original_member',display_name:'Original nickname',role:'admin',level:10,active:1,profile_public:1});
  assert.equal(db.prepare('SELECT active FROM users WHERE id=1').get()?.active,0);
  assert.equal(db.prepare('SELECT recovery_blocked FROM users WHERE id=1').get()?.recovery_blocked,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE username='admin'").get()?.n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id IN(1,2)').get()?.n,0);
  assert.equal(db.prepare(photoReadSql).get(2,0)?.data_base64,profilePhoto);
  assert.equal(db.prepare('SELECT user_id FROM legacy_content_claims WHERE source=? AND source_id=?').get(source,'old')?.user_id,2);
  assert.equal(db.prepare('SELECT actor_id FROM legacy_live_releases WHERE source=?').get(source)?.actor_id,1);
  assert.equal(db.prepare(socialSessionSql).get('3'.repeat(64),ts+3600,subject,client,'m@invalid.test'),undefined);
  assert.equal(db.prepare(adminSocialSessionSql).get('4'.repeat(64),ts+3600,subject,client,'e'.repeat(64)),undefined);
  assert.equal(db.prepare(adminSocialSessionSql).get('5'.repeat(64),ts+3600,subject,client,emailHash)?.user_id,2);
 }finally{db.close()}
});
test('migration preserves populated legacy members and registration default',()=>{
 const db=new DatabaseSync(':memory:'),files=readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort();
 for(const f of files.filter(x=>x<'0021'))db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level,profile_public,bio) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10,0,''),(2,'member','m@invalid.test','Member','fixture','member',2,1,'Original bio')");
 const q='SELECT id,username,display_name,role,level,profile_public,bio FROM users ORDER BY id',before=db.prepare(q).all();
 for(const f of files.filter(x=>x>='0021'))db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 assert.deepEqual(db.prepare(q).all(),before);
 assert.equal(db.prepare("SELECT value FROM settings WHERE key='registration_policy_id'").get()!.value,'0');
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);db.close();
});
