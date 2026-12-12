import {digest,randomToken} from './security.ts';
import {mailbox} from './mail.ts';
import {beginGoogle,exchangeGoogle,flowSecrets,boundedJson,socialClientHash,type GoogleIdentity,type OAuthFailure} from './social-login.ts';
import {googleConfig,oauthMode,type OAuthCredentials,type OAuthProvider} from './oauth-config.ts';
const endpoints={
 naver:{auth:'https://nid.naver.com/oauth2.0/authorize',token:'https://nid.naver.com/oauth2.0/token',profile:'https://openapi.naver.com/v1/nid/me'},
 kakao:{auth:'https://kauth.kakao.com/oauth/authorize',token:'https://kauth.kakao.com/oauth/token',profile:'https://kapi.kakao.com/v2/user/me'}
} as const;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const hex64=(s:string)=>/^[a-f0-9]{64}$/.test(s);
export const oauthCallback=(p:OAuthProvider,origin:string)=>origin+'/auth/'+p+'/callback';
export const providerClientHash=(p:OAuthProvider,c:OAuthCredentials)=>p==='google'?socialClientHash(googleConfig(c)):digest(p+':'+c.clientId+':'+c.origin);
export async function beginProvider(p:OAuthProvider,c:OAuthCredentials,origin:string,csrf:string){
 if(oauthMode(p,c,origin)!=='ready')throw Error('oauth_unavailable');
 if(p==='google')return beginGoogle(googleConfig(c),origin,csrf);
 const state=randomToken(),secrets=await flowSecrets(state,csrf,p),url=new URL(endpoints[p].auth);
 url.search=new URLSearchParams({client_id:c.clientId,redirect_uri:oauthCallback(p,origin),response_type:'code',state,...(p==='kakao'?{scope:'account_email'}:{})}).toString();
 return {...secrets,url:url.href,clientHash:await providerClientHash(p,c)};
}
// Naver returns a contact email, not an email_verified claim. Never use it
// to create or auto-match accounts. The route requires a verified local
// account, its password, explicit consent and an authenticated provider ID.
export async function providerIdentity(p:'naver'|'kakao',data:unknown):Promise<GoogleIdentity|null>{
 if(!object(data))return null;
 if(p==='naver'){
  if(data.resultcode!=='00'||!object(data.response))return null;
  const {id,email}=data.response;
  if(typeof id!=='string'||!/^[A-Za-z0-9_+/=-]{1,64}$/.test(id)||!mailbox(email))return null;
  return {subjectHash:await digest('naver-sub:'+id),email:email.toLowerCase()};
 }
 const id=typeof data.id==='number'&&Number.isSafeInteger(data.id)&&data.id>0?String(data.id):typeof data.id==='string'&&/^[1-9]\d{0,19}$/.test(data.id)?data.id:'';
 if(!id||!object(data.kakao_account))return null;
 const a=data.kakao_account;
 if(a.is_email_valid!==true||a.is_email_verified!==true||!mailbox(a.email))return null;
 return {subjectHash:await digest('kakao-sub:'+id),email:a.email.toLowerCase()};
}
export async function exchangeProvider(p:OAuthProvider,c:OAuthCredentials,origin:string,code:string,state:string,flow:{verifier:string;nonce:string},fetcher:typeof fetch=fetch,report:(reason:OAuthFailure)=>void=()=>{}):Promise<GoogleIdentity|null>{
 if(oauthMode(p,c,origin)!=='ready'||!hex64(state)||!hex64(flow.verifier)||!hex64(flow.nonce)||typeof code!=='string'||code.length<1||code.length>2048||!/^[-\x21-\x7e]+$/.test(code))return null;
 if(p==='google')return exchangeGoogle(googleConfig(c),origin,code,flow,fetcher,report);
 try{
  const urls=endpoints[p],signal=AbortSignal.timeout(8000),params=new URLSearchParams({grant_type:'authorization_code',code,client_id:c.clientId,client_secret:c.secret,...(p==='naver'?{state}:{redirect_uri:oauthCallback(p,origin)})});
  const tokens=await boundedJson(await fetcher(urls.token,{method:'POST',redirect:'manual',signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:params}),32768);
  if(tokens.error||typeof tokens.token_type!=='string'||tokens.token_type.toLowerCase()!=='bearer'||typeof tokens.access_token!=='string'||!/^[\x21-\x7e]{1,4096}$/.test(tokens.access_token))return null;
  const profileUrl=p==='kakao'?urls.profile+'?'+new URLSearchParams({property_keys:JSON.stringify(['kakao_account.email'])}):urls.profile;
  const profile=await boundedJson(await fetcher(profileUrl,{method:'GET',redirect:'manual',signal,headers:{Authorization:'Bearer '+tokens.access_token}}),32768);
  return providerIdentity(p,profile);
 }catch{return null}
}
