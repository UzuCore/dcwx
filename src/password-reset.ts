import {digest,randomToken,hashPassword,validPassword} from './security.ts';
import {mailbox,sendAccountMail} from './mail.ts';
import {mailReady,tokenFormat,type MailConfig} from './identity.ts';
export const RESET_TTL=900;
export const issueResetSql="INSERT INTO password_resets(user_id,email,token_hash,expires_at) SELECT id,email,?,unixepoch()+900 FROM users WHERE email=? AND role='member' AND active=1 AND email_verified_at IS NOT NULL AND withdrawn_at IS NULL AND EXISTS(SELECT 1 FROM settings WHERE key='password_reset_enabled' AND value='1') ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,token_hash=excluded.token_hash,expires_at=excluded.expires_at RETURNING user_id,email";
export const consumeResetSql="UPDATE users SET password_hash=? WHERE id=? AND role='member' AND active=1 AND withdrawn_at IS NULL AND email_verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM settings WHERE key='password_reset_enabled' AND value='1') AND EXISTS(SELECT 1 FROM password_resets r WHERE r.user_id=users.id AND r.email=users.email AND r.token_hash=? AND r.expires_at>unixepoch()) RETURNING id";
export async function issuePasswordReset(config:MailConfig,db:D1Database,email:string,fetcher:typeof fetch=fetch){
 if(!mailReady(config)||!mailbox(email))return;
 const value=randomToken(),tokenHash=await digest(value);
 const row=await db.prepare(issueResetSql).bind(tokenHash,email).first<{user_id:number;email:string}>();
 if(!row)return;
 try{
  if(!await sendAccountMail(config,db,'reset',row.user_id,row.email,value,fetcher))throw Error('mail_unavailable');
 }catch{
  await db.prepare('DELETE FROM password_resets WHERE user_id=? AND token_hash=?').bind(row.user_id,tokenHash).run();
 }
}
export async function completePasswordReset(db:D1Database,value:string,password:string){
 if(!tokenFormat(value)||!validPassword(password))return false;
 const hash=await digest(value);
 const row=await db.prepare('SELECT user_id FROM password_resets WHERE token_hash=? AND expires_at>unixepoch()').bind(hash).first<{user_id:number}>();
 if(!row)return false;
 const next=await hashPassword(password);
 const results=await db.batch([db.prepare(consumeResetSql).bind(next,row.user_id,hash),db.prepare("INSERT INTO audit_log(actor_id,action,target) SELECT ?,'password.reset',? WHERE changes()=1").bind(row.user_id,String(row.user_id))]);
 return !!results[0].results.length;
}
export const prunePasswordResets=(db:D1Database,ts:number)=>db.prepare('DELETE FROM password_resets WHERE user_id IN (SELECT user_id FROM password_resets WHERE expires_at<=? ORDER BY expires_at LIMIT 100)').bind(ts).run();
