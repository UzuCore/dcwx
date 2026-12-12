import {base64url,socialMode,type SocialConfig} from './social-login.ts';
import {digest} from './security.ts';

export const OAUTH_PROVIDERS=['google','naver','kakao'] as const;
export type OAuthProvider=typeof OAUTH_PROVIDERS[number];
export const OAUTH_LABELS:Record<OAuthProvider,string>={google:'Google',naver:'네이버',kakao:'카카오'};
export type OAuthCredentials={enabled:boolean;clientId:string;secret:string;origin:string};
export type OAuthEntry={provider:OAuthProvider;config:OAuthCredentials|null;mode:'off'|'invalid'|'ready';stored:string|null;revision:string};
export const isOAuthProvider=(value:string):value is OAuthProvider=>(OAUTH_PROVIDERS as readonly string[]).includes(value);
export const oauthSettingKey=(provider:OAuthProvider)=>'oauth_config_'+provider;
export const oauthConfigSql="SELECT key,value FROM settings WHERE key IN('oauth_config_google','oauth_config_naver','oauth_config_kakao')";
export function validOAuthOrigin(origin:string){
 try{const u=new URL(origin);return u.origin===origin&&!u.username&&!u.password&&(u.protocol==='https:'||u.protocol==='http:'&&u.hostname==='127.0.0.1')}catch{return false}
}
export function googleConfig(c:OAuthCredentials):SocialConfig{return {GOOGLE_OAUTH_ENABLED:c.enabled?'1':'0',GOOGLE_CLIENT_ID:c.clientId,GOOGLE_CLIENT_SECRET:c.secret,GOOGLE_OAUTH_ORIGIN:c.origin};}
export function credentialShape(provider:OAuthProvider,c:OAuthCredentials){
 if(typeof c.enabled!=='boolean'||typeof c.clientId!=='string'||typeof c.secret!=='string'||typeof c.origin!=='string'||!validOAuthOrigin(c.origin))return false;
 if(!c.enabled&&!c.clientId&&!c.secret)return true;
 if(provider==='google')return socialMode(googleConfig({...c,enabled:true}),c.origin)==='ready';
 return (provider==='kakao'?/^[a-fA-F0-9]{32}$/.test(c.clientId):/^[A-Za-z0-9_-]{8,160}$/.test(c.clientId))&&/^[A-Za-z0-9_-]{6,256}$/.test(c.secret);
}
export function oauthMode(provider:OAuthProvider,c:OAuthCredentials|null,origin:string):OAuthEntry['mode']{
 if(!c)return 'off';if(!credentialShape(provider,c)||c.origin!==origin)return 'invalid';return c.enabled?'ready':'off';
}
export const oauthKeyReady=(env:SocialConfig)=>typeof env.OAUTH_CONFIG_KEY==='string'&&/^[a-f0-9]{64}$/.test(env.OAUTH_CONFIG_KEY);
async function configKey(env:SocialConfig){
 if(!oauthKeyReady(env))throw Error('oauth_key_unavailable');
 return crypto.subtle.importKey('raw',Uint8Array.from(env.OAUTH_CONFIG_KEY!.match(/../g)!,s=>parseInt(s,16)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
const aad=(provider:OAuthProvider)=>new TextEncoder().encode('CloudBoard:oauth-config:v1:'+provider);
function decode(value:string,max:number){
 if(!/^[A-Za-z0-9_-]+$/.test(value)||value.length%4===1||value.length>Math.ceil(max*4/3))throw Error('oauth_ciphertext_invalid');
 const bytes=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)),c=>c.charCodeAt(0));
 if(bytes.length>max||base64url(bytes)!==value)throw Error('oauth_ciphertext_invalid');
 return bytes;
}
export async function encryptOAuthConfig(env:SocialConfig,provider:OAuthProvider,c:OAuthCredentials){
 if(!credentialShape(provider,c))throw Error('oauth_config_invalid');
 const iv=crypto.getRandomValues(new Uint8Array(12)),key=await configKey(env);
 const payload=JSON.stringify({enabled:c.enabled,clientId:c.clientId,secret:c.secret,origin:c.origin});
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(provider),tagLength:128},key,new TextEncoder().encode(payload));
 return 'v1.'+base64url(iv)+'.'+base64url(new Uint8Array(encrypted));
}
export async function decryptOAuthConfig(env:SocialConfig,provider:OAuthProvider,stored:string):Promise<OAuthCredentials|null>{
 try{
  if(typeof stored!=='string'||stored.length>2048)return null;
  const parts=stored.split('.');if(parts.length!==3||parts[0]!=='v1')return null;
  const iv=decode(parts[1],12),encrypted=decode(parts[2],1024);if(iv.length!==12||encrypted.length<16)return null;
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(provider),tagLength:128},await configKey(env),encrypted);
  const c=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)) as OAuthCredentials;
  return c&&credentialShape(provider,c)?c:null;
 }catch{return null}
}
export async function oauthEntries(env:SocialConfig,origin:string,rows:readonly {key:string;value:string}[]):Promise<OAuthEntry[]>{
 const byKey=new Map(rows.map(r=>[r.key,r.value]));
 return Promise.all(OAUTH_PROVIDERS.map(async provider=>{
  const stored=byKey.get(oauthSettingKey(provider))??null;
  let config:OAuthCredentials|null=null;
  if(stored!==null)config=await decryptOAuthConfig(env,provider,stored);
  else if(provider==='google'&&(env.GOOGLE_CLIENT_ID||env.GOOGLE_CLIENT_SECRET||env.GOOGLE_OAUTH_ENABLED==='1'))config={enabled:env.GOOGLE_OAUTH_ENABLED==='1',clientId:env.GOOGLE_CLIENT_ID||'',secret:env.GOOGLE_CLIENT_SECRET||'',origin:env.GOOGLE_OAUTH_ORIGIN||''};
  const mode=stored!==null&&!config?'invalid':oauthMode(provider,config,origin);
  return {provider,config,mode,stored,revision:stored===null?'new':await digest(stored)};
 }));
}
export async function loadOAuthEntries(db:D1Database,env:SocialConfig,origin:string){
 const result=await db.prepare(oauthConfigSql).all<{key:string;value:string}>();
 return oauthEntries(env,origin,result.results);
}
// A bounded CAS write. Revalidate the active administrator, current password
// hash and current session inside the write to prevent stale reauthorization.
export const saveOAuthConfigSql="INSERT INTO settings(key,value) SELECT ?,? WHERE EXISTS(SELECT 1 FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL AND u.password_hash=? AND s.token_hash=? AND s.expires_at>unixepoch()) AND COALESCE((SELECT value FROM settings WHERE key=?),'')=? ON CONFLICT(key) DO UPDATE SET value=excluded.value RETURNING key";
