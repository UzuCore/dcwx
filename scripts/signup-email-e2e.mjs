// Isolated database and synthetic email transport. Never send real mail.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {hashPassword} from '../src/security.ts';
import {decryptResend,openGmail,loadMailConfig} from '../src/mail-config.ts';
import {GMAIL_SCOPE,GMAIL_CALLBACK} from '../src/gmail-api.ts';
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json')),{build}=wr('esbuild');
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const sql=new DatabaseSync(':memory:');
const sha=s=>createHash('sha256').update(s).digest('hex'),token=()=>randomBytes(32).toString('hex');
const count=(s,...args)=>sql.prepare(s).get(...args).n;
let checks=0;
const check=(name,condition)=>{assert.ok(condition,name);console.log('PASS '+name);checks++};
function prepare(query,args=[]){
 function run(){const results=sql.prepare(query).all(...args);return {results,success:true,meta:{changes:sql.prepare('SELECT changes() AS n').get().n}}}
 return {query,args,bind(...a){return prepare(query,a)},async first(){return run().results[0]??null},async all(){return run()},async run(){return run()}};
}
const DB={prepare,async batch(stmts){sql.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}};
let messages=[],fail=false;
const env={DB,FILES:{},EMAIL_FROM:'sender@invalid.test',MAIL_PROVIDER:'binding',EMAIL:{async send(m){if(fail)throw Error('fixture mail failure');messages.push(m)}},MAIL_DAILY_LIMIT:'20',MAIL_MONTHLY_LIMIT:'20'};
const noMail={DB,FILES:{}};
const browser=()=>({csrf:token(),session:''});
const admin=browser(),a=browser(),b=browser();
const origin='https://fixture.invalid';
async function req(path,client=a,fields,config=env){
 const r=await worker.fetch(new Request(origin+path,{method:fields?'POST':'GET',headers:{Cookie:'cb_csrf='+client.csrf+(client.session?'; cb_session='+client.session:''),Origin:origin,'CF-Connecting-IP':client.csrf.slice(0,8),...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf:client.csrf})}:{})}),config,{waitUntil(){}});
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),cache:r.headers.get('cache-control')};
}
const reset=()=>sql.exec('DELETE FROM rate_limits');
const user=(email,username='qa_signup')=>({username,email,display_name:'QA signup',password:'Fixture-only-12345',confirm:'Fixture-only-12345'});
const proof=client=>sql.prepare('SELECT * FROM signup_email_challenges WHERE browser_hash=?').get(sha('signup-browser:'+client.csrf));
const expireCooldown=client=>sql.prepare('UPDATE signup_email_challenges SET issued_at=unixepoch()-61 WHERE browser_hash=?').run(sha('signup-browser:'+client.csrf));
const lastCode=()=>messages.at(-1).text.match(/\b\d{6}\b/)[0];
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10); UPDATE settings SET value='1' WHERE key='registration';UPDATE settings SET value='0' WHERE key='visit_stats_enabled'");
 admin.session=token();sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,1,unixepoch()+3600)').run(sha(admin.session));
 check('unconfigured mail preserves ordinary registration',(await req('/register',a,undefined,noMail)).body.includes('name="username"'));
 check('anonymous cannot enable policy',(await req('/admin/registration-policy/email',a,{enabled:'1'})).status===403);
 check('unconfigured mail cannot enable required verification',(await req('/admin/registration-policy/email',admin,{enabled:'1'},noMail)).status===400);
 check('configured mail allows admin activation',(await req('/admin/registration-policy/email',admin,{enabled:'1'})).status===303);
 check('registration starts with email and no credentials',(await req('/register')).body.includes('action="/register/email"')&&!(await req('/register')).body.includes('name="username"'));
 check('direct unverified registration denied',(await req('/register',a,user('first@invalid.test'))).status===403);
 check('send code without creating account',(await req('/register/email',a,{email:'first@invalid.test'})).status===303&&messages.length===1&&count('SELECT count(*) n FROM users')===1);
 const first=lastCode();check('code is six digits and stored only as HMAC',/^\d{6}$/.test(first)&&proof(a).code_hash.length===64&&proof(a).code_hash!==sha(first)&&proof(a).sent===1);
 check('email is bound to requesting browser',(await req('/register/verify',b,{code:first})).status===400);
 check('resend cooldown', (await req('/register/email',a,{email:'first@invalid.test'})).status===409&&messages.length===1);
 const wrong=first==='000000'?'000001':'000000';
 for(let i=0;i<5;i++)assert.equal((await req('/register/verify',a,{code:wrong})).status,400);
 check('five failed attempts invalidate code',(await req('/register/verify',a,{code:first})).status===400&&proof(a).attempts===5);
 expireCooldown(a);reset();
 check('resend creates a fresh challenge',(await req('/register/email',a,{email:'first@invalid.test'})).status===303&&messages.length===2&&proof(a).attempts===0);
 const fresh=lastCode();
 check('verify current code',(await req('/register/verify',a,{code:fresh})).status===303&&!!proof(a).verified_at);
 check('verified signup form locks address',(await req('/register')).body.includes('name="username"')&&(await req('/register')).body.includes('readonly'));
 check('verified proof cannot register another address',(await req('/register',a,user('other@invalid.test'))).status===403);
 check('verified proof cannot be used by other browser',(await req('/register',b,user('first@invalid.test'))).status===403);
 check('verified signup succeeds',(await req('/register',a,user('first@invalid.test'))).status===303);
 check('account is verified and proof consumed',!!sql.prepare("SELECT email_verified_at FROM users WHERE email='first@invalid.test'").get()?.email_verified_at&&!proof(a));
 reset();
 check('used proof cannot be replayed',(await req('/register',a,user('first@invalid.test','qa_replay'))).status===403);
 check('duplicate address does not send mail',(await req('/register/email',a,{email:'first@invalid.test'})).status===409&&messages.length===2);
 fail=true;
 check('provider failure leaves no usable code',(await req('/register/email',a,{email:'failure@invalid.test'})).status===409&&!proof(a));
 fail=false;reset();
 check('new email code issued',(await req('/register/email',a,{email:'expiry@invalid.test'})).status===303);
 sql.prepare('UPDATE signup_email_challenges SET issued_at=unixepoch()-1000,expires_at=unixepoch()-1 WHERE browser_hash=?').run(sha('signup-browser:'+a.csrf));
 check('expired code rejected',(await req('/register/verify',a,{code:lastCode()})).status===400);
 check('configured mail outage does not bypass required policy',(await req('/register',b,user('bypass@invalid.test','qa_bypass'),noMail)).status===403);
 check('admin can disable signup verification',(await req('/admin/registration-policy/email',admin,{enabled:'0'})).status===303&&count('SELECT count(*) n FROM signup_email_challenges')===0);
 reset();
 check('disabled policy permits ordinary signup',(await req('/register',b,user('ordinary@invalid.test','qa_ordinary'),noMail)).status===303);
 check('ordinary account remains unverified',sql.prepare("SELECT email_verified_at FROM users WHERE email='ordinary@invalid.test'").get()?.email_verified_at===null);
 check('mail budget counts failed sends',sql.prepare('SELECT day_attempts FROM mail_usage WHERE id=1').get().day_attempts===4);
 // The search forms only expose the requested controls. Old links and
 // server-side category/sort filtering remain supported.
 const board=await req('/board/free?sort=comments');
 const boardForm=board.body.match(/<form[^>]*class="board-search-form">([\s\S]*?)<\/form>/)?.[1];
 check('board search no duplicate category or sort inputs',!!boardForm&&boardForm.includes('name="q"')&&boardForm.includes('name="mode"')&&!/<select[^>]*name="category"|type="radio"[^>]*name="sort"/.test(boardForm)&&board.body.includes('class="board-sort"'));
 const global=(await req('/search')).body;
 check('global search retains board and period, not category',global.includes('name="board"')&&global.includes('name="period"')&&!global.includes('name="category"'));
 // Administrator-owned settings, test-only sender, encrypted storage,
 // authorization and effective production credentials on every mail path.
 const configEnv={...noMail,OAUTH_CONFIG_KEY:token(),MAIL_PROVIDER:'resend',EMAIL_FROM:'onboarding@resend.dev',RESEND_API_KEY:'re_fixture_only_123456789',TURNSTILE_SECRET_KEY:undefined};
 const password='Fixture-admin-12345';
 sql.prepare('UPDATE users SET password_hash=? WHERE id=1').run(await hashPassword(password));
 admin.session=token();sql.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,1,unixepoch()+3600)').run(sha(admin.session));
 const settings=await req('/admin/mail',admin,undefined,configEnv);
 check('administrator sees environment key in no-store settings',settings.status===200&&settings.cache?.includes('no-store')&&settings.body.includes(configEnv.RESEND_API_KEY));
 check('anonymous never sees configured key',(await req('/admin/mail',a,undefined,configEnv)).status===403&&!(await req('/admin/mail',a,undefined,configEnv)).body.includes(configEnv.RESEND_API_KEY));
 check('test-only sender cannot enable registration verification',(await req('/admin/registration-policy/email',admin,{enabled:'1'},configEnv)).status===400);
 const replacement='re_fixture_replacement_123456789',fields={revision:'new',enabled:'1',email_from:'sender@invalid.test',api_key:replacement,password};
 check('unauthorized key save denied',(await req('/admin/mail/config',a,fields,configEnv)).status===403);
 check('wrong password cannot save key',(await req('/admin/mail/config',admin,{...fields,password:'Wrong-password-1'},configEnv)).status===403);
 check('admin saves encrypted configuration',(await req('/admin/mail/config',admin,fields,configEnv)).status===303);
 const cipher=sql.prepare("SELECT value FROM settings WHERE key='mail_config_resend'").get().value;
 check('stored credential ciphertext and roundtrip',!cipher.includes(replacement)&&(await decryptResend(configEnv,cipher)).apiKey===replacement);
 check('stale config update denied',(await req('/admin/mail/config',admin,fields,configEnv)).status===409);
 const updated=await req('/admin/mail',admin,undefined,configEnv);
 check('administrator sees new key, not previous key',updated.body.includes(replacement)&&!updated.body.includes(configEnv.RESEND_API_KEY));
 for(const p of ['/','/login','/register','/search','/admin/mail']){
  const response=await req(p,a,undefined,configEnv);
  check('no public secret '+p,!response.body.includes(replacement)&&!response.body.includes(cipher)&&!response.body.includes(configEnv.OAUTH_CONFIG_KEY));
 }
 const realFetch=globalThis.fetch,requests=[];
 try{
  globalThis.fetch=async (url,opts)=>{
   assert.equal(String(url),'https://api.resend.com/emails');
   assert.equal(opts.headers.Authorization,'Bearer '+replacement);
   requests.push(JSON.parse(opts.body));
   return new Response(JSON.stringify({id:'synthetic'}),{status:200});
  };
  check('admin test uses saved credentials and simulator only',(await req('/admin/mail/test',admin,{},configEnv)).status===303&&requests[0].to[0]==='delivered@resend.dev');
  check('configured domain enables signup verification',(await req('/admin/registration-policy/email',admin,{enabled:'1'},configEnv)).status===303);
  reset();
  check('signup uses saved provider, not environment',(await req('/register/email',a,{email:'resend-fixture@invalid.test'},configEnv)).status===303&&requests[1].from==='sender@invalid.test'&&requests[1].to[0]==='resend-fixture@invalid.test');
  check('disable signup verification after test',(await req('/admin/registration-policy/email',admin,{enabled:'0'},configEnv)).status===303);
 }finally{globalThis.fetch=realFetch;}
 check('failed decryption never reuses environment key',!(await req('/admin/mail',admin,undefined,{...configEnv,OAUTH_CONFIG_KEY:token()})).body.includes(configEnv.RESEND_API_KEY));
 const revision=sha(cipher);
 check('disable stored provider without fallback',(await req('/admin/mail/config',admin,{...fields,revision,enabled:'0'},configEnv)).status===303);
 check('disabled provider cannot test',(await req('/admin/mail/test',admin,{},configEnv)).status===400);
 // Dedicated Gmail OAuth permission, callback and automatic refresh. The
 // network is mocked at exact provider endpoints; no real mail is sent.
 const gmailClient={from:'fixture.sender@gmail.com',client_id:'fixture-123456.apps.googleusercontent.com',client_secret:'fixture-client-secret-123456',password};
 const refresh='fixture-refresh-token-123456789',access='fixture-access-token-123456789';
 const cfgPage=await req('/admin/mail',admin,undefined,configEnv);
 const rev=cfgPage.body.match(/action="\/admin\/mail\/gmail\/connect"[^>]*>[\s\S]*?name="revision" value="([a-f0-9]{64})"/)?.[1];
 assert.ok(rev,'Gmail form revision');
 const connect={...gmailClient,revision:rev};
 check('Gmail settings only available to administrator',cfgPage.body.includes(GMAIL_CALLBACK)&&cfgPage.cache.includes('no-store')&&(await req('/admin/mail/gmail/connect',a,connect,configEnv)).status===403);
 check('Gmail authorization requires administrator password',(await req('/admin/mail/gmail/connect',admin,{...connect,password:'Wrong-password-1'},configEnv)).status===403);
 let auth=await req('/admin/mail/gmail/connect',admin,connect,configEnv);
 assert.equal(auth.status,303);
 let url=new URL(auth.location),state=url.searchParams.get('state');
 check('OAuth authorization asks send-only scope with offline PKCE',url.origin==='https://accounts.google.com'&&url.searchParams.get('scope')==='openid email '+GMAIL_SCOPE&&url.searchParams.get('access_type')==='offline'&&url.searchParams.get('code_challenge_method')==='S256'&&url.searchParams.get('redirect_uri')===origin+GMAIL_CALLBACK);
 check('wrong state does not consume valid authorization',(await req(GMAIL_CALLBACK+'?code=fixture&state='+token(),admin,undefined,configEnv)).location.endsWith('gmail=expired'));
 let wrongAccount=true,sendFail=false,sends=0,refreshes=0,exchanges=0,mime='';
 try{
  globalThis.fetch=async (url,opts={})=>{
   const u=String(url),headers=new Headers(opts.headers);
   if(u==='https://oauth2.googleapis.com/token'){
    const params=new URLSearchParams(opts.body);
    assert.equal(params.get('client_id'),gmailClient.client_id);
    assert.equal(params.get('client_secret'),gmailClient.client_secret);
    if(params.get('grant_type')==='authorization_code'){
     exchanges++;
     assert.equal(params.get('redirect_uri'),origin+GMAIL_CALLBACK);
     assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'),new URL(auth.location).searchParams.get('code_challenge'));
     return Response.json({access_token:access,token_type:'Bearer',refresh_token:refresh,scope:'openid email '+GMAIL_SCOPE});
    }
    assert.equal(params.get('grant_type'),'refresh_token');
    assert.equal(params.get('refresh_token'),refresh);refreshes++;
    return Response.json({access_token:access,token_type:'Bearer'});
   }
   assert.equal(headers.get('Authorization'),'Bearer '+access);
   if(u==='https://openidconnect.googleapis.com/v1/userinfo')return Response.json({email:wrongAccount?'other@gmail.com':gmailClient.from,email_verified:true});
   assert.equal(u,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
   sends++;mime=Buffer.from(JSON.parse(opts.body).raw,'base64url').toString('utf8');
   return sendFail?new Response(null,{status:403}):Response.json({id:'gmail-fixture-message'});
  };
  check('reject another Google account without sending',(await req(GMAIL_CALLBACK+'?code=fixture&state='+state,admin,undefined,configEnv)).location.endsWith('gmail=oauth')&&sends===0);
  check('callback cannot be replayed',(await req(GMAIL_CALLBACK+'?code=fixture&state='+state,admin,undefined,configEnv)).location.endsWith('gmail=expired')&&exchanges===1);
  wrongAccount=false;sendFail=true;
  auth=await req('/admin/mail/gmail/connect',admin,connect,configEnv);state=new URL(auth.location).searchParams.get('state');
  check('provider failure preserves previous configuration',(await req(GMAIL_CALLBACK+'?code=fixture&state='+state,admin,undefined,configEnv)).location.endsWith('gmail=test')&&(await loadMailConfig(DB,configEnv)).selected==='resend');
  sendFail=false;
  auth=await req('/admin/mail/gmail/connect',admin,connect,configEnv);state=new URL(auth.location).searchParams.get('state');
  check('successful OAuth and self-test selects Gmail',(await req(GMAIL_CALLBACK+'?code=fixture&state='+state,admin,undefined,configEnv)).location.endsWith('gmail=connected'));
  const gmailEntry=await loadMailConfig(DB,configEnv);
  check('Gmail credentials encrypted, Resend retained',gmailEntry.selected==='gmail'&&gmailEntry.config.MAIL_PROVIDER==='gmail'&&gmailEntry.credentials.apiKey===replacement&&!gmailEntry.gmailStored.includes(refresh)&&(await openGmail(configEnv,'credentials',gmailEntry.gmailStored)).refreshToken===refresh);
  check('Gmail MIME is send-only Unicode plain text',mime.includes('From: '+gmailClient.from+'\r\n')&&mime.includes('To: '+gmailClient.from+'\r\n')&&mime.includes('Subject: =?UTF-8?B?')&&mime.includes('Content-Transfer-Encoding: base64'));
  const page=await req('/admin/mail',admin,undefined,configEnv);
  check('admin sees Gmail client secret but never refresh token',page.body.includes(gmailClient.client_secret)&&!page.body.includes(refresh)&&!page.body.includes(gmailEntry.gmailStored));
  check('Gmail is ready for registration verification',(await req('/admin/registration-policy/email',admin,{enabled:'1'},configEnv)).status===303);
  reset();
  check('registration verification uses Gmail API and refresh',(await req('/register/email',a,{email:'gmail-fixture@invalid.test'},configEnv)).status===303&&mime.includes('To: gmail-fixture@invalid.test\r\n')&&refreshes===3&&sends===3);
  check('public response never contains Gmail secret or refresh token',!(await req('/register',a,undefined,configEnv)).body.includes(refresh)&&!(await req('/',a,undefined,configEnv)).body.includes(gmailClient.client_secret));
  check('disable registration verification after Gmail tests',(await req('/admin/registration-policy/email',admin,{enabled:'0'},configEnv)).status===303);
  check('switch back preserves Gmail credentials',(await req('/admin/mail/config',admin,{...fields,revision:gmailEntry.revision,enabled:'1'},configEnv)).status===303&&(await loadMailConfig(DB,configEnv)).selected==='resend'&&(await loadMailConfig(DB,configEnv)).gmail.from===gmailClient.from);
 }finally{globalThis.fetch=realFetch;}
 console.log('Signup email, admin mail and search '+checks+' checks passed');
}finally{sql.close()}
