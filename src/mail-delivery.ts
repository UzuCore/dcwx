import {digest,randomToken} from './security.ts';
import {deliverReservedMail,mailLimits,mailbox,mailMode,type MailConfig} from './mail.ts';
import {planText} from './mail-announcements.ts';
export const ANNOUNCEMENT_BATCH=5;
export const unsubscribePath='/mail/unsubscribe';
const active="u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL";
const reviewed="p.status='reviewed' AND s.consent_at<=p.reviewed_at";
const noAttempt="NOT EXISTS(SELECT 1 FROM mail_announcement_deliveries d WHERE d.plan_id=p.id AND d.user_id=s.user_id)";
const admin="EXISTS(SELECT 1 FROM users a WHERE a.id=? AND a.active=1 AND a.role='admin' AND a.withdrawn_at IS NULL)";
const count="(SELECT COUNT(*) FROM mail_announcement_deliveries d WHERE d.plan_id=p.id)";
const eligible="FROM mail_announcement_plans p CROSS JOIN mail_subscriptions s JOIN users u ON u.id=s.user_id JOIN mail_consent_generations g ON g.user_id=s.user_id WHERE p.id=? AND "+reviewed+" AND "+active+" AND "+noAttempt;
export const deliveryStatsSql="SELECT COUNT(*) AS attempts,COALESCE(SUM(state='accepted'),0) AS accepted,COALESCE(SUM(state IN('reserved','uncertain')),0) AS uncertain,COALESCE(SUM(state='invalid'),0) AS invalid FROM mail_announcement_deliveries WHERE plan_id=?";
export const deliveryRemainingSql="SELECT COUNT(*) AS n "+eligible;
export const deliveryCandidatesSql="SELECT p.subject,p.body,s.user_id,u.email,g.generation "+eligible+" AND p.revision=? AND "+admin+" AND "+count+"=? ORDER BY s.user_id LIMIT "+ANNOUNCEMENT_BATCH;
export const deliveryReserveSql="INSERT INTO mail_announcement_deliveries(plan_id,user_id,plan_revision,consent_generation,actor_id,token_hash,state,finished_at,daily_limit,monthly_limit) SELECT p.id,s.user_id,p.revision,g.generation,?,?,?,CASE WHEN ?='invalid' THEN unixepoch() ELSE NULL END,?,? "+eligible+" AND p.revision=? AND "+admin+" AND "+count+"=? AND s.user_id=? AND u.email=? AND g.generation=? AND p.subject=? AND p.body=? ON CONFLICT(plan_id,user_id) DO NOTHING RETURNING user_id";
export const deliveryFinalizeSql="UPDATE mail_announcement_deliveries SET state=?,finished_at=unixepoch() WHERE plan_id=? AND user_id=? AND state='reserved' AND token_hash=? RETURNING user_id";
export const unsubscribeSql="DELETE FROM mail_subscriptions WHERE user_id=(SELECT d.user_id FROM mail_announcement_deliveries d JOIN mail_consent_generations g ON g.user_id=d.user_id AND g.generation=d.consent_generation WHERE d.token_hash=?)";
export const unsubscribeToken=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function announcementOrigin(config:MailConfig){
 if(config.MAIL_ANNOUNCEMENTS_ENABLED!=='1'||!['resend','binding'].includes(mailMode(config)))return null;
 try{const raw=config.MAIL_PUBLIC_ORIGIN??'',u=new URL(raw);return u.protocol==='https:'&&u.origin===raw&&u.hostname.includes('.')?raw:null}catch{return null}
}
export type DeliveryStats={attempts:number;accepted:number;uncertain:number;invalid:number};
type Candidate={subject:string;body:string;user_id:number;email:string;generation:string};
type DeliveryResult={processed:number;accepted:number;uncertain:number;invalid:number;stop:'disabled'|'empty'|'stale'|'budget'|'provider'|'done'};
export async function dispatchAnnouncement(config:MailConfig,db:D1Database,plan:number,revision:number,actor:number,expected:number,fetcher:typeof fetch=fetch):Promise<DeliveryResult>{
 const result:DeliveryResult={processed:0,accepted:0,uncertain:0,invalid:0,stop:'disabled'};
 const origin=announcementOrigin(config),limits=mailLimits(config);
 if(!origin||!limits)return result;
 if(![plan,revision,actor,expected].every(Number.isSafeInteger)||plan<1||revision<1||actor<1||expected<0||expected>=5000){result.stop='stale';return result}
 const rows=(await db.prepare(deliveryCandidatesSql).bind(plan,revision,actor,expected).all<Candidate>()).results;
 if(!rows.length){result.stop='empty';return result}
 for(const row of rows){
  const content=planText(row.subject,row.body);
  if(!content){result.stop='stale';return result}
  const invalid=!mailbox(row.email),raw=invalid?'':randomToken(),hash=invalid?null:await digest(raw),state=invalid?'invalid':'reserved';
  try{
   const reserved=await db.prepare(deliveryReserveSql).bind(actor,hash,state,state,limits.daily,limits.monthly,plan,revision,actor,expected+result.processed,row.user_id,row.email,row.generation,row.subject,row.body).first();
   if(!reserved){result.stop='stale';return result}
  }catch(err){if(String(err).includes('mail_delivery_budget')){result.stop='budget';return result}if(String(err).includes('mail_delivery_unavailable')){result.stop='stale';return result}throw err}
  result.processed++;
  if(invalid){result.invalid++;continue}
  const accepted=await deliverReservedMail(config,{to:row.email,subject:'[CloudBoard 공지] '+content.subject,text:content.body+'\n\n서비스 공지 수신 동의에 따라 발송했습니다.\n수신 거부: '+origin+unsubscribePath+'?token='+raw},'cloudboard/announcement/'+hash,fetcher);
  // If finalization fails, the reserved row already prevents any retry.
  const finalized=await db.prepare(deliveryFinalizeSql).bind(accepted?'accepted':'uncertain',plan,row.user_id,hash).first();
  if(!finalized||!accepted){result.uncertain++;result.stop='provider';return result}
  result.accepted++;
 }
 result.stop='done';return result;
}
