import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {digest,hashPassword,sameOrigin} from '../src/security.ts';
import {Hono} from 'hono';
import {profilePhoto} from './fixtures/profile-photo.mjs';
import {getCookie} from 'hono/cookie';
import {encryptOAuthConfig,decryptOAuthConfig,oauthEntries,oauthSettingKey,saveOAuthConfigSql,credentialShape,type OAuthCredentials,type OAuthProvider} from '../src/oauth-config.ts';
import {beginProvider,exchangeProvider,providerIdentity,providerClientHash} from '../src/oauth-providers.ts';
import {oauthAdminCard,mountSocialRoutes,socialSignInControl} from '../src/social-routes.ts';
import type {Bindings,Vars} from '../src/index.ts';
import {settingsSql} from '../src/page-data.ts';
import {adminGoogleEmailHash,adminIdentityHash,socialAdminSql,adminLinkStatusSql,adminLinkStartSql,consumeAdminLinkSql,createAdminLinkSql,adminSocialSessionSql,unlinkAdminSocialSql,type SocialAdmin} from '../src/social-login.ts';
import {socialMode,socialClientHash,beginGoogle,flowSecrets,base64url,verifyGoogleToken,exchangeGoogle,socialMemberSql,identityHash,linkStartSql,loginStartSql,consumeSocialSql,createSocialLinkSql,socialSessionSql,socialLinkStatusSql,unlinkSocialSql,pruneSocialSql} from '../src/social-login.ts';

const origin='http://127.0.0.1:8794',client='1234567890-fixture.apps.googleusercontent.com';
test('Google sign-in preserves both submit and challenge link flows with a local brand icon',()=>{
 const submit=socialSignInControl('google',true),link=socialSignInControl('google',false);
 assert.match(submit,/^<button type="submit" class="btn google-signin">/);
 assert.match(link,/^<a class="btn google-signin" href="\/auth\/google">/);
 for(const html of [submit,link]){
  assert.match(html,/src="\/google-signin-g\.png\?v=1" width="18" height="18" alt="" aria-hidden="true"/);
  assert.match(html,/Google 로그인/);
  assert.doesNotMatch(html,/https?:\/\//);
 }
 for(const p of ['naver','kakao'] as const){
  assert.match(socialSignInControl(p,false),new RegExp('class="btn secondary" href="/auth/'+p+'"'));
  assert.doesNotMatch(socialSignInControl(p,true),/google-signin/);
 }
});
const config={GOOGLE_OAUTH_ENABLED:'1',GOOGLE_CLIENT_ID:client,GOOGLE_CLIENT_SECRET:'fixture-only-not-a-real-key',GOOGLE_OAUTH_ORIGIN:origin};
const browser='a'.repeat(64),state='b'.repeat(64),clientHash='c'.repeat(64),session='d'.repeat(64),otherSession='e'.repeat(64),subject='f'.repeat(64);
const time=()=>Math.floor(Date.now()/1000);
const email='member@invalid.test';
const keyEnv={OAUTH_CONFIG_KEY:'a'.repeat(64)};
const credentials:Record<OAuthProvider,OAuthCredentials>={
 google:{enabled:true,clientId:client,secret:config.GOOGLE_CLIENT_SECRET,origin},
 naver:{enabled:true,clientId:'fixture-naver-client',secret:'fixture-naver-secret',origin},
 kakao:{enabled:true,clientId:'b'.repeat(32),secret:'fixture-kakao-secret',origin}
};
test('administrator OAuth configuration is encrypted, provider-bound, visible to admin and fail-closed',async()=>{
 const rows=[];
 for(const p of ['google','naver','kakao'] as const){
  const c=credentials[p],enc=await encryptOAuthConfig(keyEnv,p,c);
  assert.ok(!enc.includes(c.secret));assert.notEqual(enc,await encryptOAuthConfig(keyEnv,p,c));
  assert.deepEqual(await decryptOAuthConfig(keyEnv,p,enc),c);
  assert.equal(await decryptOAuthConfig({},p,enc),null);
  assert.equal(await decryptOAuthConfig({OAUTH_CONFIG_KEY:'b'.repeat(64)},p,enc),null);
  assert.equal(await decryptOAuthConfig(keyEnv,p==='google'?'naver':'google',enc),null);
  const parts=enc.split('.');parts[2]=(parts[2][0]==='A'?'B':'A')+parts[2].slice(1);
  assert.equal(await decryptOAuthConfig(keyEnv,p,parts.join('.')),null);
  rows.push({key:oauthSettingKey(p),value:enc});
 }
 const entries=await oauthEntries(keyEnv,origin,rows);
 assert.deepEqual(entries.map(x=>x.mode),['ready','ready','ready']);
 for(const x of entries){
  const html=oauthAdminCard(x,origin,'test-csrf',true);
  assert.ok(html.includes(x.config!.secret)&&!html.includes(x.stored!));
  assert.ok(html.includes('name="client_secret" type="text" value="'+x.config!.secret+'"'));
  assert.ok(html.includes(origin+'/auth/'+x.provider+'/callback'));
 }
 assert.deepEqual((await oauthEntries({},origin,rows)).map(x=>x.mode),['invalid','invalid','invalid']);
 assert.deepEqual((await oauthEntries(keyEnv,'https://other.invalid',rows)).map(x=>x.mode),['invalid','invalid','invalid']);
 assert.equal((await oauthEntries(config,origin,[]))[0].mode,'ready');
 assert.equal(credentialShape('google',{...credentials.google,origin:origin+'/'}),false);
 assert.equal(credentialShape('kakao',{...credentials.kakao,secret:''}),false);
});
test('OAuth configuration CAS requires current administrator session and excludes encrypted public settings',async()=>{
 const db=fixture(),p='naver',k=oauthSettingKey(p),cipher=await encryptOAuthConfig(keyEnv,p,credentials[p]),next=await encryptOAuthConfig(keyEnv,p,{...credentials[p],enabled:false}),save=db.prepare(saveOAuthConfigSql);
 assert.equal(save.get(k,cipher,2,'fixture',session,k,''),undefined);
 assert.equal(save.get(k,cipher,1,'wrong','1'.repeat(64),k,''),undefined);
 assert.equal(save.get(k,cipher,1,'fixture',session,k,''),undefined);
 assert.ok(save.get(k,cipher,1,'fixture','1'.repeat(64),k,''));
 assert.equal(save.get(k,next,1,'fixture','1'.repeat(64),k,''),undefined);
 assert.ok(save.get(k,next,1,'fixture','1'.repeat(64),k,cipher));
 assert.ok(!db.prepare(settingsSql).all().some(x=>x.key===k));
 assert.equal((await oauthEntries(keyEnv,origin,db.prepare('SELECT key,value FROM settings WHERE key=?').all(k) as {key:string;value:string}[]))[1].mode,'off');
 db.exec("DELETE FROM sessions WHERE user_id=1");
 assert.equal(save.get(k,cipher,1,'fixture','1'.repeat(64),k,next),undefined);db.close();
});
test('Naver and Kakao OAuth use isolated state and fixed provider endpoints with strict profile validation',async()=>{
 const identities={naver:{resultcode:'00',response:{id:'synthetic-naver-id',email}},kakao:{id:123456,kakao_account:{email,is_email_valid:true,is_email_verified:true}}};
 const googleFlow=await flowSecrets(state,browser),googleHash=await providerClientHash('google',credentials.google);
 assert.equal(googleHash,await socialClientHash(config));
 for(const p of ['naver','kakao'] as const){
  const c=credentials[p],f=await flowSecrets(state,browser,p),start=await beginProvider(p,c,origin,browser),url=new URL(start.url);
  assert.notEqual(f.stateHash,googleFlow.stateHash);assert.notEqual(f.browserHash,googleFlow.browserHash);assert.notEqual(await providerClientHash(p,c),googleHash);
  assert.equal(url.origin,p==='naver'?'https://nid.naver.com':'https://kauth.kakao.com');
  assert.equal(url.searchParams.get('redirect_uri'),origin+'/auth/'+p+'/callback');assert.equal(url.searchParams.get('client_id'),c.clientId);assert.ok(!start.url.includes(c.secret));
  let calls=0;
  const mock=(async(url,init)=>{
   calls++;assert.equal(init?.redirect,'manual');assert.ok(init?.signal);
   if(calls===1){
    assert.equal(url,p==='naver'?'https://nid.naver.com/oauth2.0/token':'https://kauth.kakao.com/oauth/token');
    const body=init!.body as URLSearchParams;assert.equal(init?.method,'POST');assert.equal(body.get('client_secret'),c.secret);assert.equal(body.get('code'),'synthetic-code');
    assert.equal(body.get(p==='naver'?'state':'redirect_uri'),p==='naver'?state:origin+'/auth/kakao/callback');
    return new Response(JSON.stringify({token_type:'Bearer',access_token:'fixture-access-token',refresh_token:'discarded'}));
   }
   const profile=new URL(String(url));assert.equal(profile.origin+profile.pathname,p==='naver'?'https://openapi.naver.com/v1/nid/me':'https://kapi.kakao.com/v2/user/me');
   assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer fixture-access-token');
   return new Response(JSON.stringify(identities[p]));
  }) as typeof fetch;
  const identity=await exchangeProvider(p,c,origin,'synthetic-code',state,f,mock);assert.equal(calls,2);assert.equal(identity?.email,email);assert.equal(identity?.subjectHash,await digest(p+'-sub:'+(p==='naver'?'synthetic-naver-id':'123456')));
  assert.equal(await exchangeProvider(p,{...c,enabled:false},origin,'synthetic-code',state,f,mock),null);
  assert.equal(await exchangeProvider(p,c,origin,'synthetic-code','invalid',f,mock),null);
  for(const bad of ['{}','{"token_type":"Bearer","access_token":"x y"}','x'.repeat(32769)])assert.equal(await exchangeProvider(p,c,origin,'synthetic-code',state,f,(async()=>new Response(bad)) as typeof fetch),null);
 }
 assert.equal(await providerIdentity('naver',{resultcode:'01',response:{id:'id',email}}),null);
 assert.equal(await providerIdentity('naver',{resultcode:'00',response:{id:'id'}}),null);
 assert.equal(await providerIdentity('kakao',{id:123,kakao_account:{email,is_email_valid:true,is_email_verified:false}}),null);
 assert.equal(await providerIdentity('kakao',{id:9007199254740992,kakao_account:{email,is_email_valid:true,is_email_verified:true}}),null);
});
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
test('administrator Google connection is explicit, session-bound and does not auto-match email or change role',async()=>{
 const db=fixture(),adminSession='1'.repeat(64),googleEmail='admin-google@invalid.test',eh=await adminGoogleEmailHash(googleEmail);
 const u=db.prepare(socialAdminSql).get(1,adminSession) as SocialAdmin;
 assert.ok(u);assert.equal(db.prepare(socialAdminSql).get(2,session),undefined);
 const ih=await adminIdentityHash(u),start=db.prepare(adminLinkStartSql),consumeAdmin=db.prepare(consumeAdminLinkSql),create=db.prepare(createAdminLinkSql),login=db.prepare(adminSocialSessionSql);
 const startArgs=[state,browser,clientHash,adminSession,ih,eh,1,u.password_hash,u.email,u.email_verified_at,adminSession];
 const createArgs=[subject,clientHash,eh,1,u.password_hash,u.email,u.email_verified_at,adminSession];
 const loginArgs=['4'.repeat(64),time()+3600,subject,clientHash,eh];
 assert.equal(login.get(...loginArgs),undefined);
 assert.equal(start.get(...startArgs.slice(0,-1),session),undefined);
 assert.ok(start.get(...startArgs));
 assert.equal(consume(db,state,browser,clientHash,1,adminSession),undefined);
 assert.equal(consumeAdmin.get(state,browser,clientHash,2,session),undefined);
 assert.equal(consumeAdmin.get(state,browser,clientHash,1,session),undefined);
 assert.equal(consumeAdmin.get(state,'0'.repeat(64),clientHash,1,adminSession),undefined);
 const pending=consumeAdmin.get(state,browser,clientHash,1,adminSession)!;
 assert.equal(pending.identity_hash,ih);assert.equal(pending.admin_email_hash,eh);
 assert.equal(consumeAdmin.get(state,browser,clientHash,1,adminSession),undefined);
 assert.equal(create.get(...createArgs.slice(0,-1),session),undefined);
 assert.equal(create.get(subject,clientHash,eh,2,'fixture',email,db.prepare('SELECT email_verified_at FROM users WHERE id=2').get()!.email_verified_at,session),undefined);
 assert.ok(create.get(...createArgs));
 assert.ok(db.prepare(adminLinkStatusSql).get(1));assert.equal(db.prepare(socialLinkStatusSql).get(1),undefined);
 assert.equal(signIn(db,subject,clientHash,googleEmail),undefined);
 assert.equal(login.get(...loginArgs.slice(0,-1),'0'.repeat(64)),undefined);
 assert.equal(login.get(...loginArgs.slice(0,3),'0'.repeat(64),eh),undefined);
 assert.equal(login.get(...loginArgs)!.user_id,1);
 assert.equal(db.prepare('SELECT role FROM users WHERE id=1').get()!.role,'admin');
 assert.equal(db.prepare('SELECT email FROM users WHERE id=1').get()!.email,u.email);
 assert.equal(createLink(db),undefined); // subject cannot also belong to a member
 db.exec("UPDATE users SET password_hash='changed' WHERE id=1");
 assert.equal(count(db,'social_accounts'),0);assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id=1').get()!.n,0);
 assert.equal(login.get(...loginArgs),undefined);
 db.close();
});
test('administrator Google binding migration preserves member rows and rejects privileged generic links',()=>{
 const db=fixture('0042');
 assert.ok(createLink(db));const original=db.prepare('SELECT * FROM social_accounts').get();
 db.exec(readFileSync(new URL('../migrations/0042_admin_google_link.sql',import.meta.url),'utf8'));
 const migrated=db.prepare('SELECT * FROM social_accounts').get()!;
 assert.deepEqual({...migrated},{...original,admin_email_hash:null});
 assert.throws(()=>db.prepare('INSERT INTO social_accounts(user_id,subject_hash,client_hash) VALUES(?,?,?)').run(1,'8'.repeat(64),clientHash),/social_link_unavailable/);
 assert.throws(()=>db.prepare('INSERT INTO social_accounts(user_id,subject_hash,client_hash,admin_email_hash) VALUES(?,?,?,?)').run(3,'8'.repeat(64),clientHash,'9'.repeat(64)),/social_link_unavailable/);
 assert.throws(()=>db.prepare("INSERT INTO social_pending(state_hash,browser_hash,client_hash,mode,expires_at,admin_email_hash) VALUES(?,?,?,'login',?,?)").run(state,browser,clientHash,time()+60,'9'.repeat(64)),/social_pending_unavailable/);
 assert.ok(signIn(db));
 db.close();
});
const enc=(x:unknown)=>base64url(new TextEncoder().encode(JSON.stringify(x)));
const keyPair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const publicKey={...await crypto.subtle.exportKey('jwk',keyPair.publicKey),kid:'synthetic-rsa',alg:'RS256',use:'sig'};
const keys={keys:[publicKey]};
const claims=(nonce:string)=>({iss:'https://accounts.google.com',aud:client,azp:client,sub:'synthetic-google-subject',email,email_verified:true,nonce,iat:time(),exp:time()+3600});
async function signed(data:Record<string,unknown>,header:Record<string,unknown>={alg:'RS256',kid:'synthetic-rsa',typ:'JWT'}){
 const message=enc(header)+'.'+enc(data);
 return message+'.'+base64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keyPair.privateKey,new TextEncoder().encode(message))));
}
test('Google administrator link and subsequent login execute real routes with signed mock provider responses',async()=>{
 const db=fixture(),password='fixture-admin-password',adminToken='9'.repeat(64),googleEmail='admin-google@invalid.test',link='/admin/social/google/link';
 const pw=await hashPassword(password);
 db.prepare('UPDATE users SET password_hash=? WHERE id=1').run(pw);
 db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await digest(adminToken),1,time()+3600);
 const key=oauthSettingKey('google'),cipher=await encryptOAuthConfig(keyEnv,'google',credentials.google);
 db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(key,cipher);
 // SQLite adapter executes the very same SQL/transactions as the D1 routes.
 // Provider responses are locally signed with a synthetic key; no network calls.
 const adapter={prepare(sql:string){const bind=(...args:any[])=>({async first(){return db.prepare(sql).get(...args)??null},async all(){return {results:db.prepare(sql).all(...args)}}});return {...bind(),bind}},async batch(stmts:any[]){db.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.all());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}};
 const env={...keyEnv,DB:adapter} as unknown as Bindings,app=new Hono<{Bindings:Bindings;Variables:Vars}>();
 app.use('*',async(c,next)=>{
  const t=getCookie(c,'cb_session'),v=t?db.prepare('SELECT u.id,u.username,u.display_name,u.role,u.level,u.active FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>unixepoch() AND u.active=1').get(await digest(t)):null;
  c.set('viewer',v as Vars['viewer']);c.set('csrf',browser);
  if(c.req.method==='POST'){if(!sameOrigin(c.req.header('Origin'),c.req.url))return c.text('origin',403);const fields=Object.fromEntries(new URLSearchParams(await c.req.text()));if(fields.csrf!==browser)return c.text('csrf',403);c.set('fields',fields)}
  await next();
 });
 mountSocialRoutes(app,{page:async(c,title,body)=>c.html('<h1>'+title+'</h1>'+body),error:async(c,msg,status=400)=>c.text(msg,status),rate:async()=>true,challenge:async()=>true});
 const request=(path:string,fields?:Record<string,string>,token?:string,ticket?:string)=>app.request(origin+path,{method:fields?'POST':'GET',headers:{Origin:origin,Cookie:'cb_csrf='+browser+(token?'; cb_session='+token:'')+(ticket?'; cb_social_signup='+ticket:''),...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body:fields?new URLSearchParams({...fields,csrf:browser}):undefined},env);
 const start=async(token?:string,fields?:Record<string,string>)=>{const r=await request(token?link:'/auth/google',fields??{},token);assert.equal(r.status,303);const url=new URL(r.headers.get('Location')!);assert.equal(url.origin,'https://accounts.google.com');return url};
 const originalFetch=globalThis.fetch;
 let tokenClaims:Record<string,unknown>={},providerCalls=0;
 try{
  globalThis.fetch=(async(url,init)=>{
   providerCalls++;
   if(String(url)==='https://oauth2.googleapis.com/token'){
    const body=init?.body as URLSearchParams;
    assert.equal(body.get('code'),'synthetic-code');assert.equal(body.get('client_secret'),credentials.google.secret);
    return new Response(JSON.stringify({id_token:await signed(tokenClaims)}));
   }
   if(String(url)==='https://lh3.googleusercontent.com/a/fixture=s96-c')return new Response(Buffer.from(profilePhoto,'base64'),{headers:{'Content-Type':'image/webp'}});
   assert.equal(String(url),'https://www.googleapis.com/oauth2/v3/certs');
   return new Response(JSON.stringify(keys));
  }) as typeof fetch;
  const callback=async(url:URL,mail:string,token?:string,sub='synthetic-google-subject')=>{
   tokenClaims={...claims(url.searchParams.get('nonce')!),email:mail,sub,...(sub==='synthetic-new-member'||sub==='policy-sub'?{picture:'https://lh3.googleusercontent.com/a/fixture=s96-c'}:{})};
   return request('/auth/google/callback?'+new URLSearchParams({state:url.searchParams.get('state')!,code:'synthetic-code'}),undefined,token);
  };
  assert.equal((await request(link)).status,403);
  const html=await (await request(link,undefined,adminToken)).text();assert.ok(html.includes('name="google_email"')&&!html.includes('name="confirm"'));
  assert.equal((await request(link,{google_email:googleEmail,password:'wrong-password'},adminToken)).status,403);
  // A verified Google email matching an existing local administrator cannot
  // automatically acquire that administrator's privileges.
  let url=await start();let r=await callback(url,'admin@invalid.test');assert.equal(r.headers.get('Location'),'/auth/google?result=failed&reason=existing');
  assert.equal(count(db,'social_accounts'),0);
  url=await start(adminToken,{google_email:googleEmail,password});
  r=await callback(url,'other@invalid.test',adminToken);assert.equal(r.headers.get('Location'),link+'?result=failed&reason=email');
  assert.equal(count(db,'social_accounts'),0);
  url=await start(adminToken,{google_email:googleEmail,password});
  r=await callback(url,googleEmail,adminToken);assert.equal(r.headers.get('Location'),link);
  assert.equal(count(db,'social_accounts'),1);
  assert.equal(db.prepare('SELECT admin_email_hash FROM social_accounts WHERE user_id=1').get()!.admin_email_hash,await adminGoogleEmailHash(googleEmail));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='social.admin.link'").get()!.n,1);
  assert.equal((await callback(url,googleEmail,adminToken)).headers.get('Location'),link+'?result=failed&reason=state');
  url=await start();r=await callback(url,googleEmail);
  assert.equal(r.headers.get('Location'),'/admin');
  const cookie=r.headers.getSetCookie().find(v=>v.startsWith('cb_session='))!;
  assert.match(cookie,/Max-Age=43200/);
  const token=cookie.split(';')[0].slice('cb_session='.length);
  const row=db.prepare('SELECT user_id,expires_at FROM sessions WHERE token_hash=?').get(await digest(token))!;
  assert.equal(row.user_id,1);assert.ok(Number(row.expires_at)>=time()+43195&&Number(row.expires_at)<=time()+43200);
  assert.ok((await (await request(link,undefined,token)).text()).includes('Google 계정 연결됨'));
  assert.equal(db.prepare('SELECT email FROM users WHERE id=1').get()!.email,'admin@invalid.test');
  assert.equal((await request(link+'/unlink',{confirm:'1',password},token)).headers.get('Location'),'/login');
  assert.equal(count(db,'social_accounts'),0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id=1').get()!.n,0);
  assert.equal(providerCalls,8);
  // First-time Google login is ordinary signup, no administrator connection,
  // local password or redundant consent page. Subsequent login reuses it.
  const userEmail='new-google@invalid.test',newSub='synthetic-new-member';
  url=await start();r=await callback(url,userEmail,undefined,newSub);
  assert.equal(r.headers.get('Location'),'/');
  const newUser=db.prepare('SELECT id,role,level,active,email_verified_at,password_hash,profile_public FROM users WHERE email=?').get(userEmail)!;
  assert.equal(newUser.role,'member');assert.equal(newUser.level,2);assert.equal(newUser.active,1);assert.ok(newUser.email_verified_at);
  assert.match(String(newUser.password_hash),/^!social-only:[a-f0-9]{64}$/);assert.equal(newUser.profile_public,0);
  assert.equal(db.prepare('SELECT data_base64 FROM profile_photos WHERE user_id=?').get(newUser.id)?.data_base64,profilePhoto);
  assert.equal(db.prepare('SELECT user_id FROM social_accounts WHERE subject_hash=?').get(await digest('google-sub:'+newSub))!.user_id,newUser.id);
  const memberToken=r.headers.getSetCookie().find(v=>v.startsWith('cb_session='))!.split(';')[0].slice('cb_session='.length);
  assert.equal(db.prepare('SELECT user_id FROM sessions WHERE token_hash=?').get(await digest(memberToken))!.user_id,newUser.id);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='social.signup'").get()!.n,1);
  url=await start();r=await callback(url,userEmail,undefined,newSub);assert.equal(r.headers.get('Location'),'/');assert.equal(count(db,'users'),5);
  url=await start();r=await callback(url,userEmail,undefined,'different-subject');assert.equal(r.headers.get('Location'),'/auth/google?result=failed&reason=existing');
  assert.equal(count(db,'users'),5);
  db.exec("UPDATE settings SET value='0' WHERE key='registration'");
  url=await start();r=await callback(url,'disabled@invalid.test',undefined,'disabled-sub');assert.equal(r.headers.get('Location'),'/auth/google?result=failed&reason=registration');
  url=await start();r=await callback(url,userEmail,undefined,newSub);assert.equal(r.headers.get('Location'),'/');
  db.exec("UPDATE settings SET value='1' WHERE key='registration';INSERT INTO registration_policies(id,notice,agreement_required,profile_choice,created_by) VALUES(1,'Fixture notice',1,1,1);UPDATE settings SET value='1' WHERE key='registration_policy_id'");
  url=await start();r=await callback(url,'policy-google@invalid.test',undefined,'policy-sub');
  assert.equal(r.headers.get('Location'),'/auth/google/signup');assert.equal(count(db,'users'),5);
  const ticket=r.headers.getSetCookie().find(v=>v.startsWith('cb_social_signup='))!.split(';')[0].slice('cb_social_signup='.length);
  assert.ok(ticket&&!ticket.includes('policy-google'));
  assert.equal((await request('/auth/google/signup',undefined,undefined,ticket)).status,200);
  assert.equal((await request('/auth/google/signup',{signup_policy:'1'},undefined,ticket)).status,409);
  assert.equal((await request('/auth/google/signup',{signup_policy:'1',signup_agree:'1',signup_public:'1'},undefined,ticket+'x')).headers.get('Location'),'/auth/google?result=failed&reason=state');
  assert.equal((await request('/auth/google/signup',{signup_policy:'1',signup_agree:'1',signup_public:'1'},undefined,ticket)).headers.get('Location'),'/');
  assert.equal(count(db,'users'),6);
  const policyUser=db.prepare("SELECT role,signup_policy_id,signup_agreed_at,profile_public FROM users WHERE email='policy-google@invalid.test'").get()!;
  assert.equal(policyUser.role,'member');assert.equal(policyUser.signup_policy_id,1);assert.ok(policyUser.signup_agreed_at);assert.equal(policyUser.profile_public,1);
  assert.equal((await request('/auth/google/signup',{signup_policy:'1',signup_agree:'1',signup_public:'1'},undefined,ticket)).headers.get('Location'),'/auth/google?result=failed&reason=existing');
  assert.equal(count(db,'users'),6);
 }finally{globalThis.fetch=originalFetch;db.close()}
});
test('Google configuration is opt-in and exact-origin bound; authorization requests use OIDC email, profile and PKCE',async()=>{
 assert.equal(socialMode({},origin),'off');
 assert.equal(socialMode(config,origin),'ready');
 for(const c of [{...config,GOOGLE_CLIENT_ID:'bad'},{...config,GOOGLE_CLIENT_SECRET:''},{...config,GOOGLE_OAUTH_ORIGIN:origin+'/'},{...config,GOOGLE_OAUTH_ORIGIN:'http://example.invalid'}])assert.equal(socialMode(c,c.GOOGLE_OAUTH_ORIGIN||origin),'invalid');
 assert.equal(socialMode(config,'https://other.invalid'),'invalid');
 const f=await beginGoogle(config,origin,browser),url=new URL(f.url),q=url.searchParams;
 assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.pathname,'/o/oauth2/v2/auth');
 assert.equal(q.get('redirect_uri'),origin+'/auth/google/callback');assert.equal(q.get('response_type'),'code');assert.equal(q.get('scope'),'openid email profile');assert.equal(q.get('access_type'),'online');assert.equal(q.get('code_challenge_method'),'S256');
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
  calls++;assert.equal(init?.redirect,'manual');assert.ok(init?.signal);
  if(calls===1){
   assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(init?.method,'POST');
   const body=init!.body as URLSearchParams;assert.equal(body.get('code'),'synthetic-code');assert.equal(body.get('code_verifier'),f.verifier);assert.equal(body.get('client_secret'),config.GOOGLE_CLIENT_SECRET);assert.equal(body.get('redirect_uri'),origin+'/auth/google/callback');
   return new Response(JSON.stringify({id_token:raw,access_token:'unused-fixture',refresh_token:'unused-fixture'}));
  }
  assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');assert.equal(init?.method,'GET');assert.equal(init?.body,undefined);
  return new Response(JSON.stringify(keys));
 }) as typeof fetch;
 const result=await exchangeGoogle(config,origin,'synthetic-code',f,mock);assert.equal(calls,2);assert.deepEqual(Object.keys(result!).sort(),['email','subjectHash']);
 for(const response of [()=>new Response('bad',{status:400}),()=>new Response(null,{status:302,headers:{Location:'https://untrusted.invalid/'}}),()=>new Response('x'.repeat(32769)),()=>new Response('{}'),()=>{throw Error('synthetic transport error');}]){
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
