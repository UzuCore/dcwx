import {digest,intRange,randomToken} from './security.ts';
import {registrationPolicy,signupChoice} from './registration-policy.ts';
import {mailbox} from './mail.ts';
import {oauthSettingKey,type OAuthEntry,type OAuthProvider} from './oauth-config.ts';
import {base64url,type GoogleIdentity,type SocialConfig} from './social-login.ts';

// First successful provider authentication creates a normal member only.
// Never associate an unlinked account by matching its email, and never
// resurrect an archived/withdrawn user or assign administrator privileges.
export async function socialSignupPolicy(db:D1Database){
 const rows=await db.prepare("SELECT key,value FROM settings WHERE key IN('registration','registration_policy_id','default_member_level')").all<{key:string;value:string}>();
 const s=Object.fromEntries(rows.results.map(r=>[r.key,r.value]));
 const policyId=s.registration_policy_id||'0';
 return {enabled:s.registration==='1',policyId,policy:await registrationPolicy(db,policyId),level:intRange(s.default_member_level,1,9,2)};
}
export type SocialSignupPolicy=Awaited<ReturnType<typeof socialSignupPolicy>>;
export const requiresSignupForm=(p:SocialSignupPolicy)=>!!(p.policy&&(p.policy.notice||p.policy.agreement_required||p.policy.profile_choice));
export const socialSignupUserSql="INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at,signup_policy_id,signup_agreed_at,profile_public) SELECT ?,?,?,?,'member',?,unixepoch(),?,?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key='registration' AND value='1') AND EXISTS(SELECT 1 FROM settings WHERE key='registration_policy_id' AND value=?) AND NOT EXISTS(SELECT 1 FROM social_accounts WHERE subject_hash=?) AND COALESCE((SELECT value FROM settings WHERE key=?),'')=? ON CONFLICT DO NOTHING RETURNING id";
// D1 batch is atomic. A fresh, random username/password marker and changes()
// tie the link and session to the immediately preceding INSERT. A constraint
// failure rolls back all three writes, including ordinary signup point triggers.
export const socialSignupLinkSql="INSERT INTO social_accounts(user_id,subject_hash,client_hash) SELECT id,?,? FROM users WHERE username=? AND password_hash=? AND email=? AND role='member' AND active=1 AND email_verified_at IS NOT NULL AND changes()=1 RETURNING user_id";
export const socialSignupSessionSql="INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,u.id,? FROM users u JOIN social_accounts a ON a.user_id=u.id WHERE u.username=? AND u.password_hash=? AND u.email=? AND u.active=1 AND u.role='member' AND a.subject_hash=? AND a.client_hash=? AND changes()=1 RETURNING user_id";
export const socialSignupAuditSql="INSERT INTO audit_log(actor_id,action,target) SELECT id,'social.signup',? FROM users WHERE username=? AND password_hash=? AND changes()=1";
export async function createSocialMember(db:D1Database,x:OAuthEntry,identity:GoogleIdentity,clientHash:string,policy:SocialSignupPolicy,fields:Record<string,string>,tokenHash:string,expires:number){
 if(!policy.enabled||!mailbox(identity.email)||!['google','kakao'].includes(x.provider))return null;
 const choice=signupChoice(policy.policy,fields,Math.floor(Date.now()/1000));if(!choice)return null;
 const random=randomToken(),username='social_'+random.slice(0,17),marker='!social-only:'+random;
 const display=identity.email.split('@')[0].slice(0,40)||'회원';
 const email=identity.email.toLowerCase();
 const batch=await db.batch([
  db.prepare(socialSignupUserSql).bind(username,email,display,marker,policy.level,choice.id,choice.agreed,choice.public,policy.policyId,identity.subjectHash,oauthSettingKey(x.provider),x.stored??''),
  db.prepare(socialSignupLinkSql).bind(identity.subjectHash,clientHash,username,marker,email),
  db.prepare(socialSignupSessionSql).bind(tokenHash,expires,username,marker,email,identity.subjectHash,clientHash),
  db.prepare(socialSignupAuditSql).bind(x.provider,username,marker)
 ]);
 const a=batch[0].results[0] as {id:number}|undefined,b=batch[1].results[0] as {user_id:number}|undefined,c=batch[2].results[0] as {user_id:number}|undefined;
 return a&&b?.user_id===a.id&&c?.user_id===a.id?a:null;
}

// Only used when an operator has configured a signup notice/agreement/profile
// choice. No extra form in the default (policy 0) configuration. The ticket is
// authenticated/encrypted, bound to the browser and current provider config,
// and cannot be used to bind an existing account.
type Ticket={provider:OAuthProvider;identity:GoogleIdentity;clientHash:string;revision:string;expires:number;browserHash:string;origin:string};
const hex64=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
async function ticketKey(env:SocialConfig){
 if(!hex64(env.OAUTH_CONFIG_KEY))throw Error('signup_ticket_key');
 return crypto.subtle.importKey('raw',Uint8Array.from(env.OAUTH_CONFIG_KEY.match(/../g)!,s=>parseInt(s,16)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
const aad=new TextEncoder().encode('CloudBoard:oauth-signup:v1');
function decode(s:string,max:number){
 if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length>Math.ceil(max*4/3)||s.length%4===1)throw Error('signup_ticket');
 const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
 if(b.length>max||base64url(b)!==s)throw Error('signup_ticket');return b;
}
export async function issueSocialSignupTicket(env:SocialConfig,x:OAuthEntry,identity:GoogleIdentity,clientHash:string,csrf:string,origin:string){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data:Ticket={provider:x.provider,identity,clientHash,revision:x.revision,expires:Math.floor(Date.now()/1000)+600,browserHash:await digest('oauth-signup:'+csrf),origin};
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await ticketKey(env),new TextEncoder().encode(JSON.stringify(data)));
 return base64url(iv)+'.'+base64url(new Uint8Array(encrypted));
}
export async function readSocialSignupTicket(env:SocialConfig,raw:string,x:OAuthEntry,csrf:string,origin:string):Promise<Ticket|null>{
 try{
  if(!raw||raw.length>2048)return null;const parts=raw.split('.');if(parts.length!==2)return null;
  const iv=decode(parts[0],12);if(iv.length!==12)return null;
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},await ticketKey(env),decode(parts[1],1024));
  const t=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)) as Ticket,now=Math.floor(Date.now()/1000);
  if(!t||t.provider!==x.provider||t.revision!==x.revision||t.origin!==origin||!hex64(t.clientHash)||!hex64(t.identity?.subjectHash)||!mailbox(t.identity?.email)||t.browserHash!==await digest('oauth-signup:'+csrf)||!Number.isSafeInteger(t.expires)||t.expires<=now||t.expires>now+600)return null;
  return t;
 }catch{return null;}
}
