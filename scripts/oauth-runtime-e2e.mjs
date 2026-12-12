// Run the actual OAuth code in workerd at the Pages compatibility date.
// No real credentials, provider requests or persistent bindings are used.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url);
const wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=wranglerRequire('miniflare');
const {build}=wranglerRequire('esbuild');
const date=JSON.parse(readFileSync('wrangler.jsonc','utf8')).compatibility_date;
const source=`
import {exchangeGoogle,base64url} from './src/social-login.ts';
import {exchangeProvider} from './src/oauth-providers.ts';
import {verifyChallenge} from './src/identity.ts';
import {sendAccountMail} from './src/mail.ts';
export default {async fetch(){
 const result={};
 const origin='https://fixture.invalid',f={verifier:'a'.repeat(64),nonce:'b'.repeat(64)},state='c'.repeat(64);
 const google={enabled:true,clientId:'1234567890-fixture.apps.googleusercontent.com',secret:'synthetic-fixture-secret',origin};
 const config={GOOGLE_OAUTH_ENABLED:'1',GOOGLE_CLIENT_ID:google.clientId,GOOGLE_CLIENT_SECRET:google.secret,GOOGLE_OAUTH_ORIGIN:origin};
 let requests=0,reason='';
 const reject=async(url,init)=>{
  // A Node-only mock previously missed this native Request validation.
  const request=new Request(url,init);requests++;
  if(request.redirect!=='manual')throw Error('Redirect protection missing');
  if(request.method==='POST'&&!await request.text())throw Error('Missing request body');
  return new Response(JSON.stringify({error:'invalid_grant'}),{status:400});
 };
 await exchangeGoogle(config,origin,'fixture-code',f,reject,r=>reason=r);
 result.google=requests===1&&reason==='provider_code';
 requests=0;reason='';
 await exchangeGoogle(config,origin,'fixture-code',f,async(url,init)=>{
  const request=new Request(url,init);requests++;
  if(request.redirect!=='manual')throw Error('Redirect protection missing');
  return new Response(null,{status:302,headers:{Location:'https://untrusted.invalid/'}});
 },r=>reason=r);
 result.redirectRejected=requests===1&&reason==='provider_redirect';
 // Signed synthetic Google ID token exercises the real Workers WebCrypto,
 // response streaming, token verification and both native request paths.
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const encode=x=>base64url(new TextEncoder().encode(JSON.stringify(x)));
 const now=Math.floor(Date.now()/1000),msg=encode({alg:'RS256',kid:'fixture-key',typ:'JWT'})+'.'+encode({iss:'https://accounts.google.com',aud:google.clientId,sub:'fixture-subject',email:'fixture@invalid.test',email_verified:true,nonce:f.nonce,iat:now,exp:now+3600});
 const raw=msg+'.'+base64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))));
 const publicKey=await crypto.subtle.exportKey('jwk',pair.publicKey);
 requests=0;
 const authenticated=await exchangeGoogle(config,origin,'fixture-code',f,async(url,init)=>{
  const request=new Request(url,init);requests++;
  if(request.redirect!=='manual')throw Error('Redirect protection missing');
  if(requests===1&&request.url==='https://oauth2.googleapis.com/token')return Response.json({id_token:raw});
  if(requests===2&&request.url==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[{...publicKey,kid:'fixture-key',alg:'RS256',use:'sig'}]});
  throw Error('Unexpected request');
 });
 result.googleVerified=requests===2&&authenticated?.email==='fixture@invalid.test';
 for(const [provider,clientId] of [['naver','fixture-naver-client'],['kakao','a'.repeat(32)]]){
  requests=0;
  const identity=await exchangeProvider(provider,{enabled:true,clientId,secret:'synthetic-fixture-secret',origin},origin,'fixture-code',state,f,reject);
  result[provider]=requests===1&&identity===null;
 }
 requests=0;
 const fakeDb={prepare(){return {bind(){return {async first(){return {ok:1}}}}}}};
 const valid=await verifyChallenge({TURNSTILE_REQUIRED:'1',TURNSTILE_SITE_KEY:'fixture',TURNSTILE_SECRET_KEY:'fixture'},fakeDb,'fixture-response','login','fixture.invalid',undefined,async(url,init)=>{
  const request=new Request(url,init);requests++;
  if(request.redirect!=='manual')throw Error('Redirect protection missing');
  return Response.json({success:true,hostname:'fixture.invalid',action:'login'});
 });
 result.challenge=requests===1&&valid;
 requests=0;
 const sent=await sendAccountMail({MAIL_PROVIDER:'resend',RESEND_API_KEY:'re_fixture_only',EMAIL_FROM:'fixture@invalid.test'},fakeDb,'verification',1,'member@invalid.test','a'.repeat(64),async(url,init)=>{
  const request=new Request(url,init);requests++;
  if(request.redirect!=='manual')throw Error('Redirect protection missing');
  return Response.json({id:'fixture-mail'});
 });
 result.mail=requests===1&&sent;
 return Response.json(result);
}};
`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'ts'},bundle:true,format:'esm',platform:'neutral',write:false});
const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,logRequests:false,enableDevRegistry:false,workers:[{config:{name:'oauth-runtime-fixture',compatibilityDate:date,manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},env:{}},dev:{unsafeRegisterWorker:false}}]});
try{
 const response=await mf.dispatchFetch('http://localhost/');
 assert.equal(response.status,200);
 const result=await response.json();
 assert.deepEqual(result,{google:true,redirectRejected:true,googleVerified:true,naver:true,kakao:true,challenge:true,mail:true});
 console.log('PASS native workerd OAuth request construction and redirect rejection: '+date);
}finally{await mf.dispose()}
