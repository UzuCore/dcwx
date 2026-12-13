import {digest,validEmail} from './security.ts';
import {gmailCredentialsValid,sendGmail,type GmailCredentials} from './gmail-api.ts';
export type MailBinding={send(message:{to:string;from:string;subject:string;text:string}):Promise<unknown>};
export type MailConfig={EMAIL?:MailBinding;EMAIL_FROM?:string;MAIL_PROVIDER?:string;RESEND_API_KEY?:string;gmail?:GmailCredentials;MAIL_DAILY_LIMIT?:string;MAIL_MONTHLY_LIMIT?:string;MAIL_ANNOUNCEMENTS_ENABLED?:string;MAIL_PUBLIC_ORIGIN?:string};
export type MailKind='verification'|'reset';
export type MailMode='off'|'invalid'|'binding'|'resend'|'gmail';
export const DEFAULT_MAIL_DAY=20,DEFAULT_MAIL_MONTH=300,MAX_MAIL_DAY=100,MAX_MAIL_MONTH=1000;
export const MAIL_SUBSCRIBER_LIMIT=5000;
export function mailbox(value:unknown):value is string{
 if(typeof value!=='string'||!validEmail(value)||!/^[-\x21-\x7e]+$/.test(value)||/[<>,;:\\"()[\]]/.test(value))return false;
 const [local,domain]=value.split('@');
 return local.length<=64&&!local.startsWith('.')&&!local.endsWith('.')&&!local.includes('..')&&domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}
function limit(value:string|undefined,fallback:number,max:number){
 if(value===undefined)return fallback;
 return /^[1-9]\d{0,3}$/.test(value)&&Number(value)<=max?Number(value):null;
}
export function mailLimits(config:MailConfig){
 const daily=limit(config.MAIL_DAILY_LIMIT,DEFAULT_MAIL_DAY,MAX_MAIL_DAY),monthly=limit(config.MAIL_MONTHLY_LIMIT,DEFAULT_MAIL_MONTH,MAX_MAIL_MONTH);
 return daily===null||monthly===null||daily>monthly?null:{daily,monthly};
}
export function mailMode(config:MailConfig):MailMode{
 const choice=config.MAIL_PROVIDER;
 if(choice==='off')return 'off';
 if(choice===undefined&&!config.EMAIL&&!config.RESEND_API_KEY&&!config.EMAIL_FROM)return 'off';
 if(!mailLimits(config)||!mailbox(config.EMAIL_FROM))return 'invalid';
 if(choice==='resend')return typeof config.RESEND_API_KEY==='string'&&/^re_[A-Za-z0-9_-]{8,200}$/.test(config.RESEND_API_KEY)?'resend':'invalid';
 if(choice==='gmail')return config.gmail&&gmailCredentialsValid(config.gmail)&&config.gmail.from===config.EMAIL_FROM?'gmail':'invalid';
 if(choice===undefined||choice==='binding')return config.EMAIL&&typeof config.EMAIL.send==='function'?'binding':'invalid';
 return 'invalid';
}
export const mailReady=(config:MailConfig)=>['binding','resend','gmail'].includes(mailMode(config))&&!(config.MAIL_PROVIDER==='resend'&&/@resend\.dev$/i.test(config.EMAIL_FROM||''));
const day="unixepoch('now','start of day')",month="unixepoch('now','start of month')";
export const mailUsageSql="SELECT CASE WHEN day_start="+day+" THEN day_attempts ELSE 0 END AS day_attempts,CASE WHEN month_start="+month+" THEN month_attempts ELSE 0 END AS month_attempts FROM mail_usage WHERE id=1";
export const reserveMailBudgetSql="UPDATE mail_usage SET day_start="+day+",month_start="+month+",day_attempts=CASE WHEN day_start="+day+" THEN day_attempts+1 ELSE 1 END,month_attempts=CASE WHEN month_start="+month+" THEN month_attempts+1 ELSE 1 END WHERE id=1 AND day_start<="+day+" AND month_start<="+month+" AND (day_start<>"+day+" OR day_attempts<?) AND (month_start<>"+month+" OR month_attempts<?)";
export function reserveMailSql(kind:MailKind){
 const table=kind==='verification'?'email_challenges':'password_resets';
 const eligible=kind==='verification'?'u.email_verified_at IS NULL':"u.email_verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM settings WHERE key='password_reset_enabled' AND value='1')";
 return reserveMailBudgetSql+" AND EXISTS(SELECT 1 FROM "+table+" t JOIN users u ON u.id=t.user_id WHERE t.user_id=? AND t.email=? AND u.email=t.email AND t.token_hash=? AND t.expires_at>unixepoch() AND u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND "+eligible+") RETURNING id";
}
const messages={
 verification:{subject:'CloudBoard 이메일 인증',intro:'CloudBoard 이메일 인증 코드입니다. 로그인 상태에서 회원정보의 이메일 인증 화면에 입력하세요.'},
 reset:{subject:'CloudBoard 비밀번호 재설정',intro:'CloudBoard에서 요청한 비밀번호 재설정 코드입니다. 직접 열어 둔 사이트의 비밀번호 찾기 화면에 입력하세요.'}
};
async function accepted(response:Response){
 if(!response.ok){await response.body?.cancel().catch(()=>{});return false;}
 const reader=response.body?.getReader();if(!reader)return false;
 try{
  let length=0;const chunks:Uint8Array[]=[];
  for(;;){const next=await reader.read();if(next.done)break;length+=next.value.byteLength;if(length>8192){await reader.cancel();return false;}chunks.push(next.value);}
  const bytes=new Uint8Array(length);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length;}
  const value=JSON.parse(new TextDecoder().decode(bytes));
  return typeof value?.id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value.id);
 }catch{return false;}finally{reader.releaseLock();}
}
// Internal transport for already reserved, single-recipient messages. Never mount as a route.
export async function deliverReservedMail(config:MailConfig,message:{to:string;subject:string;text:string},idempotency:string,fetcher:typeof fetch=fetch){
 const mode=mailMode(config);
 if((mode!=='binding'&&mode!=='resend'&&mode!=='gmail')||!mailbox(message.to)||!mailbox(config.EMAIL_FROM))return false;
 const payload={from:config.EMAIL_FROM,...message};
 try{
  if(mode==='binding'){await config.EMAIL!.send(payload);return true;}
  if(mode==='gmail')return sendGmail(config.gmail!,message.to,message.subject,message.text,await digest(idempotency),fetcher);
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+config.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':idempotency},body:JSON.stringify({...payload,to:[message.to]})});
  return await accepted(response);
 }catch{return false;}
}
// One reservation per account attempt, even if the provider rejects or times out.
export async function sendAccountMail(config:MailConfig,db:D1Database,kind:MailKind,userId:number,email:string,code:string,fetcher:typeof fetch=fetch){
 const mode=mailMode(config),limits=mailLimits(config);
 if(!mailReady(config)||!limits||!mailbox(email)||!Number.isSafeInteger(userId)||userId<1||!Object.hasOwn(messages,kind)||!/^[a-f0-9]{64}$/.test(code))return false;
 const hash=await digest(code);
 const reserved=await db.prepare(reserveMailSql(kind)).bind(limits.daily,limits.monthly,userId,email,hash).first();
 if(!reserved)return false;
 const template=messages[kind],message={to:email,subject:template.subject,text:template.intro+'\n\n'+code+'\n\n15분 동안 유효하며, 요청하지 않았다면 무시하세요. 코드를 다른 사람에게 알려주지 마세요.'};
 return deliverReservedMail(config,message,'cloudboard/'+kind+'/'+hash,fetcher);
}
export const subscriptionSql="SELECT u.email_verified_at,u.active,u.role,u.withdrawn_at,s.consent_at FROM users u LEFT JOIN mail_subscriptions s ON s.user_id=u.id WHERE u.id=?";
export const subscribeSql="INSERT INTO mail_subscriptions(user_id) SELECT id FROM users WHERE id=? AND active=1 AND role='member' AND withdrawn_at IS NULL AND email_verified_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM mail_subscriptions WHERE user_id=users.id) RETURNING user_id";
