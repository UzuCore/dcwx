import {digest,hex,randomToken} from './security.ts';
import {deliverReservedMail,mailReady,mailbox,mailLimits,reserveMailBudgetSql,type MailConfig} from './mail.ts';

export const SIGNUP_EMAIL_TTL=900;
const policy="EXISTS(SELECT 1 FROM settings WHERE key='registration' AND value='1') AND EXISTS(SELECT 1 FROM settings WHERE key='signup_email_required' AND value='1')";
export const signupBrowserHash=(browser:string)=>digest('signup-browser:'+browser);
const validBrowser=(browser:string)=>/^[a-f0-9]{64}$/.test(browser);
function otp(){
 const n=new Uint32Array(1);
 do{crypto.getRandomValues(n)}while(n[0]>=4294000000);
 return String(n[0]%1000000).padStart(6,'0');
}
// A database dump alone must not permit a million offline guesses. Bind
// the code to the high-entropy, HttpOnly browser token (not stored in D1).
async function codeHash(browser:string,email:string,nonce:string,code:string){
 const encoder=new TextEncoder(),key=await crypto.subtle.importKey('raw',encoder.encode(browser),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify(['signup-email-v1',email,nonce,code])))));
}
const eligible=" AND NOT EXISTS(SELECT 1 FROM users WHERE email=? COLLATE NOCASE)";
const issueSql="INSERT INTO signup_email_challenges(browser_hash,email,nonce,code_hash,issued_at,expires_at) SELECT ?,?,?,?,unixepoch(),unixepoch()+900 WHERE "+policy+eligible+" ON CONFLICT(browser_hash) DO UPDATE SET email=excluded.email,nonce=excluded.nonce,code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,attempts=0,sent=0,verified_at=NULL WHERE signup_email_challenges.issued_at<=unixepoch()-60 RETURNING nonce";
const reserveSql=reserveMailBudgetSql+" AND "+policy+" AND EXISTS(SELECT 1 FROM signup_email_challenges WHERE browser_hash=? AND nonce=? AND sent=0 AND expires_at>unixepoch()) RETURNING id";
export type SignupEmailState={email:string;nonce:string;attempts:number;verified_at:number|null;expires_at:number;sent:number};
export async function signupEmailState(db:D1Database,browser:string){
 if(!validBrowser(browser))return null;
 return db.prepare("SELECT email,nonce,attempts,verified_at,expires_at,sent FROM signup_email_challenges WHERE browser_hash=? AND expires_at>unixepoch() AND "+policy).bind(await signupBrowserHash(browser)).first<SignupEmailState>();
}
export async function issueSignupEmail(config:MailConfig,db:D1Database,browser:string,email:string,fetcher:typeof fetch=fetch){
 if(!validBrowser(browser)||!mailReady(config)||!mailbox(email))return false;
 email=email.toLowerCase();
 const limits=mailLimits(config)!;
 const browserHash=await signupBrowserHash(browser),nonce=randomToken(),code=otp(),hash=await codeHash(browser,email,nonce,code);
 if(!await db.prepare(issueSql).bind(browserHash,email,nonce,hash,email).first())return false;
 try{
  if(!await db.prepare(reserveSql).bind(limits.daily,limits.monthly,browserHash,nonce).first())throw Error('mail_budget');
  const accepted=await deliverReservedMail(config,{to:email,subject:'CloudBoard 회원가입 이메일 인증',text:'회원가입 인증번호: '+code+'\n\n15분 동안 유효합니다. 직접 열어 둔 회원가입 화면에 입력하세요. 요청하지 않았다면 무시하세요. 인증번호를 다른 사람에게 알려주지 마세요.'},'cloudboard/signup/'+nonce,fetcher);
  if(!accepted)throw Error('mail_unavailable');
  return !!await db.prepare("UPDATE signup_email_challenges SET sent=1 WHERE browser_hash=? AND nonce=? AND expires_at>unixepoch() AND "+policy+" RETURNING nonce").bind(browserHash,nonce).first();
 }catch{
  await db.prepare('DELETE FROM signup_email_challenges WHERE browser_hash=? AND nonce=? AND sent=0').bind(browserHash,nonce).run();
  return false;
 }
}
export async function verifySignupEmail(db:D1Database,browser:string,code:string){
 if(!validBrowser(browser)||!/^\d{6}$/.test(code))return false;
 const state=await signupEmailState(db,browser);
 if(!state||!state.sent||state.verified_at!==null||state.attempts>=5)return false;
 const hash=await codeHash(browser,state.email,state.nonce,code);
 const result=await db.prepare("UPDATE signup_email_challenges SET attempts=attempts+1,verified_at=CASE WHEN code_hash=? THEN unixepoch() ELSE NULL END,expires_at=CASE WHEN code_hash=? THEN unixepoch()+900 ELSE expires_at END WHERE browser_hash=? AND nonce=? AND sent=1 AND verified_at IS NULL AND attempts<5 AND expires_at>unixepoch() AND "+policy+" RETURNING verified_at").bind(hash,hash,await signupBrowserHash(browser),state.nonce).first<{verified_at:number|null}>();
 return !!result?.verified_at;
}
export async function pruneSignupEmails(db:D1Database,ts:number){
 return db.prepare('DELETE FROM signup_email_challenges WHERE browser_hash IN (SELECT browser_hash FROM signup_email_challenges WHERE expires_at<=? ORDER BY expires_at,browser_hash LIMIT 100)').bind(ts).run();
}
