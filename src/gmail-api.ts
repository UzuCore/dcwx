// Gmail's least-privilege send-only API, using offline OAuth authorization.
// No SMTP, mailbox reading, arbitrary endpoints, or automatic send retries.
import {base64url} from './social-login.ts';
export const GMAIL_SCOPE='https://www.googleapis.com/auth/gmail.send';
export const GMAIL_CALLBACK='/admin/mail/gmail/callback';
export type GmailClient={from:string;clientId:string;secret:string};
export type GmailCredentials=GmailClient&{refreshToken:string};
export const gmailClientValid=(c:GmailClient)=>typeof c.from==='string'&&/^[a-z0-9][a-z0-9.]{0,63}@gmail\.com$/i.test(c.from)&&typeof c.clientId==='string'&&/^[A-Za-z0-9_-]{8,220}\.apps\.googleusercontent\.com$/.test(c.clientId)&&typeof c.secret==='string'&&/^[A-Za-z0-9_-]{6,256}$/.test(c.secret);
export const gmailCredentialsValid=(c:GmailCredentials)=>gmailClientValid(c)&&typeof c.refreshToken==='string'&&/^[\x21-\x7e]{10,2048}$/.test(c.refreshToken);
const encoder=new TextEncoder();
const tokenText=(v:unknown,max=2048):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x21-\x7e]+$/.test(v);
export async function googleJson(response:Response,max=16384):Promise<Record<string,unknown>|null>{
 if(!response.ok){await response.body?.cancel().catch(()=>{});return null;}
 const reader=response.body?.getReader();if(!reader)return null;
 try{
  let n=0;const chunks:Uint8Array[]=[];
  for(;;){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>max){await reader.cancel();return null;}chunks.push(r.value);}
  const buf=new Uint8Array(n);let p=0;for(const chunk of chunks){buf.set(chunk,p);p+=chunk.length;}
  const parsed=JSON.parse(new TextDecoder().decode(buf));return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;
 }catch{return null;}finally{reader.releaseLock();}
}
export async function gmailAuthorization(c:GmailClient,origin:string,state:string,verifier:string){
 const challenge=base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(verifier))));
 const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 u.search=new URLSearchParams({client_id:c.clientId,redirect_uri:origin+GMAIL_CALLBACK,response_type:'code',scope:'openid email '+GMAIL_SCOPE,state,code_challenge:challenge,code_challenge_method:'S256',access_type:'offline',prompt:'consent select_account',login_hint:c.from}).toString();
 return u.toString();
}
async function tokenRequest(c:GmailClient,params:Record<string,string>,fetcher:typeof fetch){
 return googleJson(await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.secret,...params})}));
}
function scopedToken(x:Record<string,unknown>|null,refresh=false){
 return x&&tokenText(x.access_token,4096)&&String(x.token_type).toLowerCase()==='bearer'&&(typeof x.scope==='string'?x.scope.split(/\s+/).includes(GMAIL_SCOPE):refresh&&x.scope===undefined)?x.access_token:null;
}
export async function exchangeGmail(c:GmailClient,origin:string,code:string,verifier:string,fetcher:typeof fetch=fetch):Promise<GmailCredentials|null>{
 if(!gmailClientValid(c)||!tokenText(code,1024))return null;
 try{
  const x=await tokenRequest(c,{grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:origin+GMAIL_CALLBACK},fetcher);
  const access=scopedToken(x);if(!access||!x||!tokenText(x.refresh_token))return null;
  const identity=await googleJson(await fetcher('https://openidconnect.googleapis.com/v1/userinfo',{redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+access}}));
  if(identity?.email_verified!==true||typeof identity.email!=='string'||identity.email.toLowerCase()!==c.from.toLowerCase())return null;
  const result={...c,refreshToken:x.refresh_token};
  return gmailCredentialsValid(result)?result:null;
 }catch{return null;}
}
const b64=(s:string)=>btoa(Array.from(encoder.encode(s),x=>String.fromCharCode(x)).join(''));
// RFC 5322 MIME, encoded Korean subject and plain-text body. No user value
// may inject a header; the shared mail transport validates the mailboxes.
export function gmailRaw(from:string,to:string,subject:string,text:string,id:string){
 if(!/^[\x21-\x7e]+$/.test(from)||! /^[\x21-\x7e]+$/.test(to)||/[\r\n\x00-\x1f\x7f]/.test(subject)||subject.length>250||text.length>20000||! /^[a-f0-9]{64}$/.test(id))return null;
 // Fold encoded words by code point, below RFC 2047's 75-char limit.
 const words:string[]=[];let word='';
 for(const ch of subject){if(encoder.encode(word+ch).length>42){words.push('=?UTF-8?B?'+b64(word)+'?=');word='';}word+=ch;}
 if(word)words.push('=?UTF-8?B?'+b64(word)+'?=');
 const body=b64(text.replace(/\r\n?|\n/g,'\r\n')).match(/.{1,76}/g)?.join('\r\n')??'';
 return base64url(encoder.encode(['From: '+from,'To: '+to,'Subject: '+words.join('\r\n '),'Date: '+new Date().toUTCString(),'Message-ID: <'+id+'@cloudboard.invalid>','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',body,''].join('\r\n')));
}
export async function sendGmail(c:GmailCredentials,to:string,subject:string,text:string,id:string,fetcher:typeof fetch){
 if(!gmailCredentialsValid(c))return false;
 const raw=gmailRaw(c.from,to,subject,text,id);if(!raw)return false;
 try{
  const x=await tokenRequest(c,{grant_type:'refresh_token',refresh_token:c.refreshToken},fetcher);
  const access=scopedToken(x,true);if(!access)return false;
  const accepted=await googleJson(await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({raw})}));
  return typeof accepted?.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(accepted.id);
 }catch{return false;}
}
