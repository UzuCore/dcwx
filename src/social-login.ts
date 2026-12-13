import {digest,equal,randomToken} from './security.ts';
import {mailbox} from './mail.ts';
import {googlePicture} from './google-photo.ts';
export type SocialConfig={GOOGLE_OAUTH_ENABLED?:string;GOOGLE_CLIENT_ID?:string;GOOGLE_CLIENT_SECRET?:string;GOOGLE_OAUTH_ORIGIN?:string;OAUTH_CONFIG_KEY?:string};
export const SOCIAL_TTL=300,SOCIAL_MAX_LINKS=5000;
const CALLBACK='/auth/google/callback';
const AUTH='https://accounts.google.com/o/oauth2/v2/auth',TOKEN='https://oauth2.googleapis.com/token',JWKS='https://www.googleapis.com/oauth2/v3/certs';
const hex64=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function socialMode(c:SocialConfig,origin:string){
 if(c.GOOGLE_OAUTH_ENABLED!=='1')return 'off' as const;
 const id=c.GOOGLE_CLIENT_ID,secret=c.GOOGLE_CLIENT_SECRET,configured=c.GOOGLE_OAUTH_ORIGIN;
 // An exact configured origin; local loopback is allowed only for development.
 try{
  const u=new URL(configured||'');
  if(u.origin!==configured||u.origin!==origin||u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&u.hostname==='127.0.0.1'))return 'invalid' as const;
 }catch{return 'invalid' as const;}
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{10,160}\.apps\.googleusercontent\.com$/.test(id)||typeof secret!=='string'||!/^[A-Za-z0-9_-]{16,256}$/.test(secret))return 'invalid' as const;
 return 'ready' as const;
}
export const socialClientHash=(c:SocialConfig)=>digest('google:'+c.GOOGLE_CLIENT_ID+':'+c.GOOGLE_OAUTH_ORIGIN);
export function base64url(bytes:Uint8Array){
 return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function decode(raw:string,max:number){
 if(raw.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(raw)||raw.length%4===1)throw Error('invalid_encoding');
 const bytes=Uint8Array.from(atob(raw.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-raw.length%4)%4)),c=>c.charCodeAt(0));
 if(bytes.length>max||base64url(bytes)!==raw)throw Error('invalid_encoding');
 return bytes;
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
async function shaBase64(value:string){return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));}
export async function flowSecrets(state:string,csrf:string,provider:'google'|'naver'|'kakao'='google'){
 if(!hex64(state)||!hex64(csrf))throw Error('invalid_state');
 const [stateHash,browserHash,verifier,nonce]=await Promise.all([digest(provider+'-state:'+state),digest(provider+'-browser:'+csrf),digest(provider+'-pkce:'+state+':'+csrf),digest(provider+'-nonce:'+state+':'+csrf)]);
 return {stateHash,browserHash,verifier,nonce,challenge:await shaBase64(verifier)};
}
export async function beginGoogle(c:SocialConfig,origin:string,csrf:string){
 if(socialMode(c,origin)!=='ready')throw Error('unavailable');
 const state=randomToken(),secrets=await flowSecrets(state,csrf);
 const url=new URL(AUTH);
 url.search=new URLSearchParams({client_id:c.GOOGLE_CLIENT_ID!,redirect_uri:origin+CALLBACK,response_type:'code',scope:'openid email profile',state,nonce:secrets.nonce,code_challenge:secrets.challenge,code_challenge_method:'S256',access_type:'online',prompt:'select_account'}).toString();
 return {...secrets,url:url.href,clientHash:await socialClientHash(c)};
}
export async function boundedJson(response:Response,max:number){
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw Error('provider_failure');}
 const reader=response.body?.getReader();if(!reader)throw Error('provider_failure');
 try{
  const chunks:Uint8Array[]=[];let length=0;
  for(;;){const chunk=await reader.read();if(chunk.done)break;length+=chunk.value.byteLength;if(length>max){await reader.cancel();throw Error('provider_response_limit');}chunks.push(chunk.value);}
  const bytes=new Uint8Array(length);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.length;}
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!object(value))throw Error('provider_response');return value;
 }finally{reader.releaseLock();}
}
export type GoogleIdentity={subjectHash:string;email:string;picture?:string};
export async function verifyGoogleToken(raw:string,client:string,nonce:string,keys:unknown,ts:number):Promise<GoogleIdentity|null>{
 try{
  if(typeof raw!=='string'||raw.length>12288||!hex64(nonce)||!Number.isSafeInteger(ts))return null;
  const parts=raw.split('.');if(parts.length!==3)return null;
  const parse=(s:string,max:number)=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s,max)));
  const header=parse(parts[0],1024),claims=parse(parts[1],8192);
  if(!object(header)||header.alg!=='RS256'||typeof header.kid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(header.kid)||Object.keys(header).some(k=>!['alg','kid','typ'].includes(k))||(header.typ!==undefined&&header.typ!=='JWT')||!object(claims)||!object(keys)||!Array.isArray(keys.keys)||keys.keys.length>20)return null;
  const matching=keys.keys.filter(k=>object(k)&&k.kid===header.kid);
  if(matching.length!==1)return null;
  const k=matching[0];
  if(k.kty!=='RSA'||k.alg!=='RS256'||k.use!=='sig'||typeof k.n!=='string'||typeof k.e!=='string')return null;
  const modulus=decode(k.n,512),exponent=decode(k.e,4);
  if(modulus.length<256||modulus.length>512||modulus[0]<128||!exponent.length)return null;
  const signature=decode(parts[2],512);if(signature.length!==modulus.length)return null;
  const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:k.n,e:k.e,alg:'RS256',ext:true}, {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,new TextEncoder().encode(parts[0]+'.'+parts[1])))return null;
  const {iss,aud,azp,sub,email,email_verified,iat,exp,nbf}=claims;
  if(iss!=='https://accounts.google.com'&&iss!=='accounts.google.com')return null;
  if(aud!==client||(azp!==undefined&&azp!==client)||typeof claims.nonce!=='string'||!equal(claims.nonce,nonce)||typeof sub!=='string'||!/^[A-Za-z0-9_-]{1,255}$/.test(sub)||email_verified!==true||!mailbox(email))return null;
  if(typeof iat!=='number'||typeof exp!=='number'||!Number.isSafeInteger(iat)||!Number.isSafeInteger(exp)||iat>ts+60||iat<ts-600||exp<=ts||exp<=iat||exp-iat>7200||(nbf!==undefined&&(typeof nbf!=='number'||!Number.isSafeInteger(nbf)||nbf>ts+60)))return null;
  const picture=googlePicture(claims.picture);
  return {subjectHash:await digest('google-sub:'+sub),email:email.toLowerCase(),...(picture?{picture}:{})};
 }catch{return null;}
}
export type OAuthFailure='provider_client'|'provider_code'|'provider_redirect'|'provider_response'|'provider_keys'|'provider_identity'|'provider_network';
export async function exchangeGoogle(c:SocialConfig,origin:string,code:string,flow:{verifier:string;nonce:string},fetcher:typeof fetch=fetch,report:(reason:OAuthFailure)=>void=()=>{}){
 if(socialMode(c,origin)!=='ready'||typeof code!=='string'||code.length<1||code.length>2048||!/^[-\x21-\x7e]+$/.test(code)||!hex64(flow.verifier)||!hex64(flow.nonce))return null;
 try{
  const signal=AbortSignal.timeout(8000);
  // Workers compatibility dates before 2026-12-22 do not support redirect:error.
  // Manual redirects + explicit non-2xx rejection keep credentials on the
  // intended endpoint without requiring a runtime-wide compatibility change.
  const response=await fetcher(TOKEN,{method:'POST',redirect:'manual',signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,client_id:c.GOOGLE_CLIENT_ID!,client_secret:c.GOOGLE_CLIENT_SECRET!,redirect_uri:origin+CALLBACK,code_verifier:flow.verifier})});
  if(response.status>=300&&response.status<400){await response.body?.cancel().catch(()=>{});report('provider_redirect');return null}
  if(!response.ok){
   let reason:OAuthFailure=response.status===401?'provider_client':'provider_response';
   try{const body=await boundedJson(new Response(response.body),8192);
    if(body.error==='invalid_client'||body.error==='unauthorized_client')reason='provider_client';
    else if(body.error==='invalid_grant')reason='provider_code';
    else if(body.error==='redirect_uri_mismatch')reason='provider_redirect';
   }catch{}
   report(reason);return null;
  }
  const tokens=await boundedJson(response,32768);
  if(typeof tokens.id_token!=='string'||tokens.id_token.length>12288){report('provider_response');return null}
  let keys:unknown;
  try{keys=await boundedJson(await fetcher(JWKS,{method:'GET',redirect:'manual',signal}),32768)}catch{report('provider_keys');return null}
  const identity=await verifyGoogleToken(tokens.id_token,c.GOOGLE_CLIENT_ID!,flow.nonce,keys,Math.floor(Date.now()/1000));
  if(!identity)report('provider_identity');
  return identity;
 }catch{report('provider_network');return null;}
}
const eligible="u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL";
const liveSession="EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.token_hash=? AND s.expires_at>unixepoch())";
export const socialLinkStatusSql="SELECT u.email_verified_at, a.created_at FROM users u LEFT JOIN social_accounts a ON a.user_id=u.id WHERE u.id=? AND u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL";
export type SocialMember={password_hash:string;email:string;email_verified_at:number};
export const identityHash=(u:SocialMember)=>digest('google-link:'+JSON.stringify([u.password_hash,u.email,u.email_verified_at]));
export const socialMemberSql="SELECT u.password_hash,u.email,u.email_verified_at FROM users u WHERE u.id=? AND "+eligible+" AND "+liveSession;
export const linkStartSql="INSERT INTO social_pending(state_hash,browser_hash,client_hash,mode,user_id,session_hash,identity_hash,expires_at) SELECT ?,?,?,'link',u.id,?,?,unixepoch()+300 FROM users u WHERE u.id=? AND u.password_hash=? AND u.email=? AND u.email_verified_at=? AND "+eligible+" AND "+liveSession+" AND NOT EXISTS(SELECT 1 FROM social_accounts a WHERE a.user_id=u.id) RETURNING state_hash";
export const loginStartSql="INSERT INTO social_pending(state_hash,browser_hash,client_hash,mode,user_id,session_hash,expires_at) VALUES(?,?,?,'login',NULL,NULL,unixepoch()+300) RETURNING state_hash";
export const consumeSocialSql="DELETE FROM social_pending WHERE state_hash=? AND browser_hash=? AND client_hash=? AND expires_at>unixepoch() AND ((mode='login' AND ?=0) OR (mode='link' AND user_id=? AND session_hash=? AND EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=social_pending.user_id AND "+eligible+" AND s.token_hash=social_pending.session_hash AND s.expires_at>unixepoch()))) RETURNING mode,user_id,session_hash,identity_hash";
export const createSocialLinkSql="INSERT INTO social_accounts(user_id,subject_hash,client_hash) SELECT u.id,?,? FROM users u WHERE u.id=? AND u.email=? AND u.password_hash=? AND u.email_verified_at=? AND "+eligible+" AND "+liveSession+" ON CONFLICT DO NOTHING RETURNING user_id";
export const socialSessionSql="INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,u.id,? FROM social_accounts a JOIN users u ON u.id=a.user_id WHERE a.subject_hash=? AND a.client_hash=? AND u.email=? AND "+eligible+" RETURNING user_id";
export const unlinkSocialSql="DELETE FROM social_accounts WHERE user_id=? AND EXISTS(SELECT 1 FROM users u WHERE u.id=social_accounts.user_id AND u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.password_hash=? AND "+liveSession+") RETURNING user_id";
export const pruneSocialSql="DELETE FROM social_pending WHERE state_hash IN(SELECT state_hash FROM social_pending WHERE expires_at<=? ORDER BY expires_at,state_hash LIMIT 200)";
export const pruneSocial=(db:D1Database,ts:number)=>db.prepare(pruneSocialSql).bind(ts).run();

// Separate admin queries. Ordinary member linking still requires verified local
// email; an admin instead proves current password + live session and a specific
// Google identity. No automatic association by email or legacy profile.
const adminEligible="u.active=1 AND u.role='admin' AND u.withdrawn_at IS NULL";
export type SocialAdmin={password_hash:string;email:string;email_verified_at:number|null};
export const adminIdentityHash=(u:SocialAdmin)=>digest('admin-google-link:'+JSON.stringify([u.password_hash,u.email,u.email_verified_at]));
export const adminGoogleEmailHash=(email:string)=>digest('admin-google-email:'+email.toLowerCase());
export const socialAdminSql="SELECT u.password_hash,u.email,u.email_verified_at FROM users u WHERE u.id=? AND "+adminEligible+" AND "+liveSession;
export const adminLinkStatusSql="SELECT created_at,client_hash FROM social_accounts WHERE user_id=? AND admin_email_hash IS NOT NULL";
export const adminLinkStartSql="INSERT INTO social_pending(state_hash,browser_hash,client_hash,mode,user_id,session_hash,identity_hash,expires_at,admin_email_hash) SELECT ?,?,?,'link',u.id,?,?,unixepoch()+300,? FROM users u WHERE u.id=? AND u.password_hash=? AND u.email=? AND u.email_verified_at IS ? AND "+adminEligible+" AND "+liveSession+" AND NOT EXISTS(SELECT 1 FROM social_accounts a WHERE a.user_id=u.id) RETURNING state_hash";
export const consumeAdminLinkSql="DELETE FROM social_pending WHERE state_hash=? AND browser_hash=? AND client_hash=? AND expires_at>unixepoch() AND mode='link' AND admin_email_hash IS NOT NULL AND user_id=? AND session_hash=? AND EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=social_pending.user_id AND "+adminEligible+" AND s.token_hash=social_pending.session_hash AND s.expires_at>unixepoch()) RETURNING identity_hash,admin_email_hash";
export const createAdminLinkSql="INSERT INTO social_accounts(user_id,subject_hash,client_hash,admin_email_hash) SELECT u.id,?,?,? FROM users u WHERE u.id=? AND u.password_hash=? AND u.email=? AND u.email_verified_at IS ? AND "+adminEligible+" AND "+liveSession+" ON CONFLICT DO NOTHING RETURNING user_id";
export const adminSocialSessionSql="INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,u.id,? FROM social_accounts a JOIN users u ON u.id=a.user_id WHERE a.subject_hash=? AND a.client_hash=? AND a.admin_email_hash=? AND "+adminEligible+" RETURNING user_id";
export const unlinkAdminSocialSql="DELETE FROM social_accounts WHERE user_id=? AND admin_email_hash IS NOT NULL AND EXISTS(SELECT 1 FROM users u WHERE u.id=social_accounts.user_id AND "+adminEligible+" AND u.password_hash=? AND "+liveSession+") RETURNING user_id";
