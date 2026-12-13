import type {C} from './index.ts';
import {digest,hex} from './security.ts';
import {mailMode,mailbox,type MailConfig} from './mail.ts';
import {oauthKeyReady} from './oauth-config.ts';
import type {SocialConfig} from './social-login.ts';
import {gmailCredentialsValid,type GmailCredentials} from './gmail-api.ts';
type Env=MailConfig&SocialConfig;
export const mailConfigKey='mail_config_resend';
export const gmailConfigKey='mail_config_gmail',gmailPendingKey='mail_config_gmail_pending',mailProviderKey='mail_config_provider',gmailSenderKey='mail_config_gmail_sender';
export type ResendCredentials={enabled:boolean;from:string;apiKey:string};
export function validResend(c:ResendCredentials){
 return typeof c.enabled==='boolean'&&typeof c.from==='string'&&typeof c.apiKey==='string'&&((!c.enabled&&!c.from&&!c.apiKey)||(mailbox(c.from)&&/^re_[A-Za-z0-9_-]{8,200}$/.test(c.apiKey)));
}
async function key(env:Env){
 if(!oauthKeyReady(env))throw Error('mail_config_key');
 return crypto.subtle.importKey('raw',Uint8Array.from(env.OAUTH_CONFIG_KEY!.match(/../g)!,s=>parseInt(s,16)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
const aad=new TextEncoder().encode('CloudBoard:mail-config:resend:v1');
const bytes=(v:string)=>Uint8Array.from(v.match(/../g)!,s=>parseInt(s,16));
export async function sealGmail(env:Env,kind:'credentials'|'pending',value:unknown){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('CloudBoard:mail:gmail:'+kind+':v1')},await key(env),new TextEncoder().encode(JSON.stringify(value)));
 return 'v1.'+hex(iv)+'.'+hex(new Uint8Array(body));
}
export async function openGmail<T>(env:Env,kind:'credentials'|'pending',stored:string):Promise<T|null>{
 try{
  const m=/^v1\.([a-f0-9]{24})\.([a-f0-9]{32,16000})$/.exec(stored);if(!m||m[2].length%2)return null;
  const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(m[1]),additionalData:new TextEncoder().encode('CloudBoard:mail:gmail:'+kind+':v1')},await key(env),bytes(m[2]));
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)) as T;
 }catch{return null;}
}
export async function encryptResend(env:Env,c:ResendCredentials){
 if(!validResend(c))throw Error('mail_config_invalid');
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await key(env),new TextEncoder().encode(JSON.stringify(c)));
 return 'v1.'+hex(iv)+'.'+hex(new Uint8Array(body));
}
export async function decryptResend(env:Env,stored:string):Promise<ResendCredentials|null>{
 try{
  const m=/^v1\.([a-f0-9]{24})\.([a-f0-9]{32,2048})$/.exec(stored);
  if(!m||m[2].length%2)return null;
  const body=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(m[1]),additionalData:aad},await key(env),bytes(m[2]));
  const c=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)) as ResendCredentials;
  return c&&validResend(c)?c:null;
 }catch{return null;}
}
export async function loadMailConfig(db:D1Database,env:Env){
 const rows=await db.prepare("SELECT key,value FROM settings WHERE key IN(?,?,?,?)").bind(mailConfigKey,gmailConfigKey,mailProviderKey,gmailSenderKey).all<{key:string;value:string}>();
 const map=new Map(rows.results.map(r=>[r.key,r.value])),stored=map.get(mailConfigKey)??null;
 const credentials=stored===null?null:await decryptResend(env,stored);
 // Do not fall back to an old environment key after encrypted settings
 // have been disabled or if the stored ciphertext cannot be decrypted.
 const resend:MailConfig=stored===null?env:{...env,MAIL_PROVIDER:credentials?.enabled?'resend':'off',EMAIL_FROM:credentials?.from,RESEND_API_KEY:credentials?.apiKey};
 const gmailStored=map.get(gmailConfigKey)??null,raw=gmailStored?await openGmail<GmailCredentials>(env,'credentials',gmailStored):null;
 const gmail=raw&&gmailCredentialsValid(raw)?raw:null,providerStored=map.get(mailProviderKey)??null,selected=providerStored??'resend';
 const config:MailConfig=selected==='gmail'?{...env,MAIL_PROVIDER:gmail?'gmail':'off',EMAIL_FROM:gmail?.from,gmail:gmail??undefined,RESEND_API_KEY:undefined}:selected==='resend'?resend:{...env,MAIL_PROVIDER:'off'};
 const gmailSender=map.get(gmailSenderKey)??'';
 return {config,resend,stored,credentials,gmail,gmailStored,gmailSender,providerStored,selected,invalid:selected==='gmail'?!gmail:stored!==null&&!credentials,revision:stored===null?'new':await digest(stored)};
}
export type MailEntry=Awaited<ReturnType<typeof loadMailConfig>>;
export function mailEntry(c:C){
 let p=c.get('mailPromise');if(!p){p=loadMailConfig(c.env.DB,c.env);c.set('mailPromise',p);}return p;
}
export async function effectiveMail(c:C){return (await mailEntry(c)).config;}
export function resendTestOnly(config:MailConfig){
 return mailMode(config)==='resend'&&/\@resend\.dev$/i.test(config.EMAIL_FROM||'');
}
