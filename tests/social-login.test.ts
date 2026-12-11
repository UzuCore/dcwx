import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {digest} from '../src/security.ts';
import {socialMode,socialClientHash,beginGoogle,flowSecrets,base64url,verifyGoogleToken,exchangeGoogle,socialMemberSql,identityHash,linkStartSql,loginStartSql,consumeSocialSql,createSocialLinkSql,socialSessionSql,socialLinkStatusSql,unlinkSocialSql,pruneSocialSql} from '../src/social-login.ts';

const origin='http://127.0.0.1:8794',client='1234567890-fixture.apps.googleusercontent.com';
const config={GOOGLE_OAUTH_ENABLED:'1',GOOGLE_CLIENT_ID:client,GOOGLE_CLIENT_SECRET:'fixture-only-not-a-real-key',GOOGLE_OAUTH_ORIGIN:origin};
const browser='a'.repeat(64),state='b'.repeat(64),clientHash='c'.repeat(64),session='d'.repeat(64),otherSession='e'.repeat(64),subject='f'.repeat(64);
const time=()=>Math.floor(Date.now()/1000);
const email='member@invalid.test';
function fixture(before='9999'){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')&&f<before).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2),(3,'other','other@invalid.test','Other','fixture','member',2),(4,'unverified','unverified@invalid.test','Unverified','fixture','member',2);UPDATE users SET email_verified_at=unixepoch() WHERE id IN(1,2,3)");
 const put=db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)');
 put.run(session,2,time()+3600);put.run(otherSession,3,time()+3600);put.run('1'.repeat(64),1,time()+3600);put.run('2'.repeat(64),4,time()+3600);
 return db;
}
const count=(db:DatabaseSync,t:string)=>db.prepare('SELECT COUNT(*) AS n FROM '+t).get()!.n;
async function beginLink(db:DatabaseSync,sh=session,uid=2,st=state,bh=browser){
 const u=db.prepare(socialMemberSql).get(uid,sh) as any;
 if(!u)return null;
 return db.prepare(linkStartSql).get(st,bh,clientHash,sh,await identityHash(u),uid,u.password_hash,u.email,u.email_verified_at,sh);
}
function createLink(db:DatabaseSync,sub=subject,uid=2,mail=email,sh=session){
 const u=db.prepare('SELECT password_hash,email_verified_at FROM users WHERE id=?').get(uid)!;
 return db.prepare(createSocialLinkSql).get(sub,clientHash,uid,mail,u.password_hash,u.email_verified_at,sh);
}
const consume=(db:DatabaseSync,st=state,bh=browser,ch=clientHash,uid=2,sh=session)=>db.prepare(consumeSocialSql).get(st,bh,ch,uid,uid,sh);
const signIn=(db:DatabaseSync,sub=subject,ch=clientHash,mail=email,token='3'.repeat(64))=>db.prepare(socialSessionSql).get(token,time()+3600,sub,ch,mail);
const enc=(x:unknown)=>base64url(new TextEncoder().encode(JSON.stringify(x)));
const keyPair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const publicKey={...await crypto.subtle.exportKey('jwk',keyPair.publicKey),kid:'synthetic-rsa',alg:'RS256',use:'sig'};
const keys={keys:[publicKey]};
const claims=(nonce:string)=>({iss:'https://accounts.google.com',aud:client,azp:client,sub:'synthetic-google-subject',email,email_verified:true,nonce,iat:time(),exp:time()+3600});
async function signed(data:Record<string,unknown>,header:Record<string,unknown>={alg:'RS256',kid:'synthetic-rsa',typ:'JWT'}){
 const message=enc(header)+'.'+enc(data);
 return message+'.'+base64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keyPair.privateKey,new TextEncoder().encode(message))));
}
test('Google configuration is opt-in and exact-origin bound; authorization requests use only OIDC email and PKCE',async()=>{
 assert.equal(socialMode({},origin),'off');
 assert.equal(socialMode(config,origin),'ready');
 for(const c of [{...config,GOOGLE_CLIENT_ID:'bad'},{...config,GOOGLE_CLIENT_SECRET:''},{...config,GOOGLE_OAUTH_ORIGIN:origin+'/'},{...config,GOOGLE_OAUTH_ORIGIN:'http://example.invalid'}])assert.equal(socialMode(c,c.GOOGLE_OAUTH_ORIGIN||origin),'invalid');
 assert.equal(socialMode(config,'https://other.invalid'),'invalid');
 const f=await beginGoogle(config,origin,browser),url=new URL(f.url),q=url.searchParams;
 assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.pathname,'/o/oauth2/v2/auth');
 assert.equal(q.get('redirect_uri'),origin+'/auth/google/callback');assert.equal(q.get('response_type'),'code');assert.equal(q.get('scope'),'openid email');assert.equal(q.get('access_type'),'online');assert.equal(q.get('code_challenge_method'),'S256');
 assert.equal(q.get('code_challenge'),f.challenge);assert.equal(q.get('nonce'),f.nonce);assert.ok(!url.href.includes(config.GOOGLE_CLIENT_SECRET)&&!url.href.includes(f.verifier)&&!url.href.includes(browser));
 const same=await flowSecrets(q.get('state')!,browser);assert.equal(same.stateHash,f.stateHash);assert.equal(same.verifier,f.verifier);assert.equal(same.nonce,f.nonce);assert.equal(f.clientHash,await socialClientHash(config));
 const wrong=await flowSecrets(q.get('state')!,state);assert.notEqual(wrong.verifier,f.verifier);assert.notEqual(wrong.browserHash,f.browserHash);
 await assert.rejects(flowSecrets('short',browser));await assert.rejects(beginGoogle({},origin,browser));
});
test('RS256 ID token requires a valid trusted key, correct issuer, client, fresh expiry, nonce and verified email',async()=>{
 const nonce='9'.repeat(64),valid=claims(nonce),raw=await signed(valid);
 assert.deepEqual(await verifyGoogleToken(raw,client,nonce,keys,time()),{subjectHash:await digest('google-sub:'+valid.sub),email});
 const cases=[{iss:'https://example.invalid'},{aud:'other-client'},{aud:[client]},{azp:'other-client'},{nonce:'8'.repeat(64)},{email_verified:false},{email_verified:'true'},{email:'bad'},{sub:''},{exp:time()-1},{iat:time()-900},{iat:time()+120},{nbf:time()+120},{exp:time()+9000}];
 for(const invalid of cases)assert.equal(await verifyGoogleToken(await signed({...valid,...invalid}),client,nonce,keys,time()),null,JSON.stringify(invalid));
 for(const header of [{alg:'none',kid:'synthetic-rsa'},{alg:'HS256',kid:'synthetic-rsa'},{alg:'RS256',kid:'unknown'},{alg:'RS256',kid:'synthetic-rsa',jku:'https://example.invalid/key'},{alg:'RS256',kid:'synthetic-rsa',crit:['custom']}])assert.equal(await verifyGoogleToken(await signed(valid,header),client,nonce,keys,time()),null);
 const [h,p,s]=raw.split('.');
 assert.equal(await verifyGoogleToken(h+'.'+enc({...valid,sub:'tampered'})+'.'+s,client,nonce,keys,time()),null);
 assert.equal(await verifyGoogleToken(h+'.'+p+'.'+(s[0]==='A'?'B':'A')+s.slice(1),client,nonce,keys,time()),null);
 for(const invalidKeys of [{keys:[]},{keys:[publicKey,publicKey]},{keys:[{...publicKey,use:'enc'}]},{keys:[{...publicKey,n:'AQAB'}]},{keys:Array.from({length:21},()=>publicKey)}])assert.equal(await verifyGoogleToken(raw,client,nonce,invalidKeys,time()),null);
});
test('mocked provider exchange is bounded, fixed-destination and does not retain access or refresh tokens',async()=>{
 const f=await flowSecrets(state,browser),raw=await signed(claims(f.nonce));let calls=0;
 const mock=(async(url,init)=>{
  calls++;assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  if(calls===1){
   assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init?.method,'POST');
   const body=init!.body as URLSearchParams;assert.equal(body.get('code'),'synthetic-code');assert.equal(body.get('code_verifier'),f.verifier);assert.equal(body.get('client_secret'),config.GOOGLE_CLIENT_SECRET);assert.equal(body.get('redirect_uri'),origin+'/auth/google/callback');
   return new Response(JSON.stringify({id_token:raw,access_token:'unused-fixture',refresh_token:'unused-fixture'}));
  }
  assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');assert.equal(init?.method,'GET');assert.equal(init?.body,undefined);
  return new Response(JSON.stringify(keys));
 }) as typeof fetch;
 const result=await exchangeGoogle(config,origin,'synthetic-code',f,mock);assert.equal(calls,2);assert.deepEqual(Object.keys(result!).sort(),['email','subjectHash']);
 for(const response of [()=>new Response('bad',{status:400}),()=>new Response('x'.repeat(32769)),()=>new Response('{}'),()=>{throw Error('synthetic transport error');}]){
  let n=0;assert.equal(await exchangeGoogle(config,origin,'synthetic-code',f,(async()=>{n++;return response();}) as typeof fetch),null);assert.equal(n,1);
 }
 assert.equal(await exchangeGoogle({},origin,'synthetic-code',f,mock),null);assert.equal(await exchangeGoogle(config,origin,'x'.repeat(2049),f,mock),null);assert.equal(calls,2);
});
test('pending state is browser/client/session bound, consumed once, and rejects expired or invalidated attempts',async()=>{
 const db=fixture();
 assert.ok(await beginLink(db));assert.equal(consume(db,state,'0'.repeat(64)),undefined);assert.equal(consume(db,state,browser,'0'.repeat(64)),undefined);assert.equal(consume(db,state,browser,clientHash,3,otherSession),undefined);assert.equal(consume(db,state,browser,clientHash,2,otherSession),undefined);
 assert.equal(consume(db)!.mode,'link');assert.equal(consume(db),undefined);
 assert.equal(await beginLink(db,otherSession),null);assert.equal(await beginLink(db,'1'.repeat(64),1),null);assert.equal(await beginLink(db,'2'.repeat(64),4),null);
 assert.ok(db.prepare(loginStartSql).get(state,browser,clientHash));assert.equal(consume(db),undefined);assert.equal(consume(db,state,browser,clientHash,0,'')!.mode,'login');assert.equal(consume(db,state,browser,clientHash,0,''),undefined);
 assert.ok(await beginLink(db));db.exec("UPDATE users SET password_hash='changed' WHERE id=2");assert.equal(consume(db),undefined);
 db.prepare(loginStartSql).get(state,browser,clientHash);db.prepare(pruneSocialSql).run(time()+301);assert.equal(count(db,'social_pending'),0);
 assert.throws(()=>db.prepare("INSERT INTO social_pending(state_hash,browser_hash,client_hash,mode,expires_at) VALUES(?,?,?,'login',?)").run(state,browser,clientHash,time()-1),/social_pending_unavailable/);db.close();
});
test('explicit linking is unique and current-account only; a matching email by itself never creates a session',()=>{
 const db=fixture();
 assert.equal(signIn(db),undefined);assert.equal(createLink(db,subject,2,'other@invalid.test'),undefined);assert.equal(createLink(db,subject,2,email,otherSession),undefined);
 assert.equal(createLink(db,subject,1,'admin@invalid.test','1'.repeat(64)),undefined);
 assert.equal(createLink(db,subject,4,'unverified@invalid.test','2'.repeat(64)),undefined);
 assert.ok(createLink(db));assert.equal(count(db,'social_accounts'),1);assert.ok(db.prepare(socialLinkStatusSql).get(2)!.created_at);
 assert.equal(createLink(db,subject,3,'other@invalid.test',otherSession),undefined);assert.equal(createLink(db,'0'.repeat(64)),undefined);
 assert.equal(signIn(db,'0'.repeat(64)),undefined);assert.equal(signIn(db,subject,'0'.repeat(64)),undefined);assert.equal(signIn(db,subject,clientHash,'other@invalid.test'),undefined);
 assert.equal(signIn(db)!.user_id,2);assert.equal(db.prepare('SELECT user_id FROM sessions WHERE token_hash=?').get('3'.repeat(64))!.user_id,2);
 assert.equal(db.prepare(unlinkSocialSql).get(2,'bad',session),undefined);assert.equal(db.prepare(unlinkSocialSql).get(2,'fixture',otherSession),undefined);
 assert.ok(db.prepare(unlinkSocialSql).get(2,'fixture',session));assert.equal(count(db,'social_accounts'),0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=2').get()!.n,0);assert.equal(signIn(db),undefined);
 db.close();
});
test('credential and account lifecycle changes revoke connections and sessions; final link checks current identity',()=>{
 for(const sql of ["UPDATE users SET email='changed@invalid.test' WHERE id=2","UPDATE users SET email_verified_at=NULL WHERE id=2","UPDATE users SET password_hash='new' WHERE id=2","UPDATE users SET active=0 WHERE id=2","UPDATE users SET role='admin',level=10 WHERE id=2","UPDATE users SET active=0,withdrawn_at=unixepoch() WHERE id=2"]){
  const db=fixture();assert.ok(createLink(db));assert.ok(signIn(db));db.exec(sql);
  assert.equal(count(db,'social_accounts'),0,sql);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=2').get()!.n,0,sql);assert.equal(signIn(db),undefined,sql);db.close();
 }
 const db=fixture(),u=db.prepare(socialMemberSql).get(2,session)!;
 db.exec('UPDATE users SET email_verified_at=email_verified_at+1 WHERE id=2');
 assert.equal(db.prepare(createSocialLinkSql).get(subject,clientHash,2,email,u.password_hash,u.email_verified_at,session),undefined);
 db.close();
});
test('social migration preserves existing accounts; caps and bounded expiry cleanup are enforced',()=>{
 const db=fixture('0028'),users=db.prepare('SELECT * FROM users ORDER BY id').all(),sessions=db.prepare('SELECT * FROM sessions ORDER BY token_hash').all(),settings=db.prepare('SELECT * FROM settings ORDER BY key').all();
 db.exec(readFileSync(new URL('../migrations/0028_social_login.sql',import.meta.url),'utf8'));
 assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),users);assert.deepEqual(db.prepare('SELECT * FROM sessions ORDER BY token_hash').all(),sessions);assert.deepEqual(db.prepare('SELECT * FROM settings ORDER BY key').all(),settings);
 const insert=db.prepare(loginStartSql),hex=(n:number)=>n.toString(16).padStart(64,'0');
 db.exec('BEGIN');for(let i=1;i<=1000;i++)insert.get(hex(i),hex(i),clientHash);db.exec('COMMIT');
 assert.throws(()=>insert.get(hex(1001),hex(1001),clientHash),/social_pending_unavailable/);assert.equal(db.prepare(pruneSocialSql).run(time()+301).changes,200);assert.equal(count(db,'social_pending'),800);
 db.exec("WITH RECURSIVE n(x) AS(VALUES(5) UNION ALL SELECT x+1 FROM n WHERE x<5005) INSERT INTO users(id,username,email,display_name,password_hash,email_verified_at) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture',unixepoch() FROM n");
 const link=db.prepare('INSERT INTO social_accounts(user_id,subject_hash,client_hash) VALUES(?,?,?)');
 db.exec('BEGIN');for(let i=5;i<5005;i++)link.run(i,hex(i),clientHash);db.exec('COMMIT');
 assert.equal(count(db,'social_accounts'),5000);assert.throws(()=>link.run(5005,hex(5005),clientHash),/social_link_unavailable/);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);db.close();
});
