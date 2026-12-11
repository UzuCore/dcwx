import {mailLimits,mailMode,type MailConfig} from './mail.ts';
export const MAIL_PLAN_CAP=100;
export type PlanStatus='draft'|'reviewed'|'cancelled';
export type MailPlan={id:number;subject:string;body:string;status:PlanStatus;revision:number;created_by:number;last_actor_id:number;created_at:number;updated_at:number;reviewed_by:number|null;reviewed_at:number|null;reviewed_count:number|null};
export const announcementAudienceSql="SELECT COUNT(*) AS n FROM mail_subscriptions s CROSS JOIN users u ON u.id=s.user_id WHERE u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL";
const admin="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
const scalars=(s:string)=>!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(s);
// No HTML or external transport is generated. The preview is displayed as escaped text.
export function planText(subject:unknown,body:unknown){
 if(typeof subject!=='string'||typeof body!=='string'||subject.length>120||body.length>4000||/[\x00-\x1f\x7f-\x9f]/.test(subject)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(body)||!scalars(subject)||!scalars(body))return null;
 const s=subject.trim(),b=body.replace(/\r\n?/g,'\n').trim();
 return s.length&&b.length?{subject:s,body:b}:null;
}
export function planNumber(value:unknown,allowZero=false){
 if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,9})$/.test(value))return null;
 const n=Number(value);return Number.isSafeInteger(n)&&n>=(allowZero?0:1)?n:null;
}
export const planListSql="SELECT id,subject,status,revision,created_at,updated_at,reviewed_count FROM mail_announcement_plans ORDER BY id DESC LIMIT 100";
export const planDetailSql="SELECT * FROM mail_announcement_plans WHERE id=?";
export const planCreateSql="INSERT INTO mail_announcement_plans(subject,body,created_by,last_actor_id) SELECT ?,?,?,? WHERE "+admin+" RETURNING id";
const touch="last_actor_id=?,updated_at=unixepoch(),revision=revision+1";
const match=" WHERE id=? AND revision=? AND "+admin;
export const planEditSql="UPDATE mail_announcement_plans SET subject=?,body=?,"+touch+match+" AND status='draft' RETURNING id";
export const planReviewSql="UPDATE mail_announcement_plans SET status='reviewed',reviewed_by=?,reviewed_at=unixepoch(),reviewed_count=("+announcementAudienceSql+"),"+touch+match+" AND status='draft' RETURNING id";
export const planReopenSql="UPDATE mail_announcement_plans SET status='draft',reviewed_by=NULL,reviewed_at=NULL,reviewed_count=NULL,"+touch+match+" AND status='reviewed' RETURNING id";
export const planCancelSql="UPDATE mail_announcement_plans SET status='cancelled',"+touch+match+" AND status IN('draft','reviewed') RETURNING id";
export function planBudget(config:MailConfig,usage:{day_attempts:number;month_attempts:number},audience:number){
 const limits=mailLimits(config);
 if(!limits)return {configured:false,daily:0,monthly:0,todayPotential:0,monthPotential:0};
 const daily=Math.max(0,limits.daily-usage.day_attempts),monthly=Math.max(0,limits.monthly-usage.month_attempts);
 return {configured:['resend','binding'].includes(mailMode(config)),daily,monthly,todayPotential:Math.min(audience,daily,monthly),monthPotential:Math.min(audience,monthly)};
}
