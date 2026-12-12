import {accessGate} from './access-points.ts';
export const REPORT_RETENTION=90*86400;
export const REPORT_REASONS=[['spam','스팸·광고'],['abuse','괴롭힘·욕설'],['privacy','개인정보 노출'],['illegal','불법·유해 콘텐츠'],['other','기타']] as const;
export type ReportReason=typeof REPORT_REASONS[number][0];
export const reportReason=(raw:string)=>REPORT_REASONS.some(([k])=>k===raw)?raw as ReportReason:null;
export type ReportState='open'|'resolved'|'dismissed';
export const reportState=(raw:string|undefined):ReportState=>raw==='resolved'||raw==='dismissed'?raw:'open';
export const normalizeTerm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\p{Default_Ignorable_Code_Point}/gu,'').replace(/\s+/gu,' ').trim();
export function literalTerm(raw:string){
 if(raw.length>256)return null;
 const term=normalizeTerm(raw),n=Array.from(term).length;
 return n>=2&&n<=64&&!/[\u0000-\u001f\u007f]/u.test(term)?term:null;
}
export function containsForbidden(terms:string[],...text:string[]){
 if(!terms.length)return false;
 return text.some(s=>{const normalized=normalizeTerm(s);return terms.some(t=>normalized.includes(t));});
}
export type Policy={revision:number;filter_enabled:number;spam_enabled:number};
export const policySql='SELECT p.revision,p.filter_enabled,p.spam_enabled,t.term FROM moderation_policy p LEFT JOIN forbidden_terms t ON p.filter_enabled=1 WHERE p.id=1 ORDER BY t.term LIMIT 101';
export const policyGuard='COALESCE(?,(SELECT revision FROM moderation_policy WHERE id=1))=(SELECT revision FROM moderation_policy WHERE id=1)';
export async function contentPolicy(db:D1Database,admin:boolean,...text:string[]){
 if(admin)return {revision:null,blocked:false};
 const rows=(await db.prepare(policySql).all<Policy&{term:string|null}>()).results;
 if(!rows.length||rows.length>100)throw Error('Moderation policy unavailable');
 const policy=rows[0],terms=rows.flatMap(r=>r.term===null?[]:[r.term]);
 return {revision:policy.revision,blocked:policy.filter_enabled===1&&containsForbidden(terms,...text)};
}
import {groupGate} from './group-access.ts';
import {commentVisible} from './comment-privacy.ts';
export const visibleTarget=" FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=? LEFT JOIN comments x ON x.id=? AND x.post_id=p.id AND x.deleted=0 WHERE p.id=? AND b.slug=? AND p.deleted=0 AND u.active=1 AND u.role='member' AND b.enabled=1 AND "+groupGate('b.group_id','u.id','0')+" AND u.level>=b.list_level AND u.level>=b.read_level AND (p.secret=0 OR p.author_id=u.id) AND "+accessGate('read','u.id','0')+" AND (?=0 OR (x.id IS NOT NULL AND "+commentVisible('x','p','u.id','0')+")) AND u.id<>COALESCE(x.author_id,p.author_id)";
export type ReportTarget={uid:number;post:number;slug:string;comment:number};
const args=(t:ReportTarget)=>[t.uid,t.comment,t.post,t.slug,t.comment];
export const reportTargetSql='SELECT p.id AS post_id,COALESCE(x.id,0) AS comment_id,COALESCE(x.author_id,p.author_id) AS target_user_id'+visibleTarget;
export async function reportContent(db:D1Database,t:ReportTarget,reason:ReportReason,detail:string){
 const sql='INSERT INTO content_reports(post_id,comment_id,reporter_id,target_user_id,reason,detail) SELECT p.id,COALESCE(x.id,0),u.id,COALESCE(x.author_id,p.author_id),?,?'+visibleTarget+' ON CONFLICT(reporter_id,post_id,comment_id) DO NOTHING RETURNING id';
 return !!await db.prepare(sql).bind(reason,detail,...args(t)).first<{id:number}>();
}
export async function blockAuthor(db:D1Database,t:ReportTarget){
 const sql='INSERT INTO message_blocks(user_id,blocked_user_id) SELECT u.id,COALESCE(x.author_id,p.author_id)'+visibleTarget+' ON CONFLICT DO NOTHING RETURNING blocked_user_id';
 return !!await db.prepare(sql).bind(...args(t)).first<{blocked_user_id:number}>();
}
export const targetArgs=args;
export async function reviewReport(db:D1Database,id:number,actor:number,state:'resolved'|'dismissed'){
 return !!await db.prepare("UPDATE content_reports SET state=?,reviewed_by=?,reviewed_at=unixepoch() WHERE id=? AND state='open' AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='admin' AND active=1) RETURNING id").bind(state,actor,id,actor).first<{id:number}>();
}
export function moderationFailure(err:unknown){
 const s=String(err);
 if(s.includes('moderation_flood'))return '작성 간격이 너무 짧거나 직전 내용과 같습니다. 잠시 후 다시 시도하세요.';
 if(s.includes('report_capacity'))return '신고 접수 한도에 도달했습니다. 이전 신고의 처리를 기다려 주세요.';
 if(s.includes('report_target'))return '신고할 수 없는 대상입니다.';
 if(s.includes('forbidden_terms_cap'))return '금지어는 최대 100개까지 등록할 수 있습니다.';
 return null;
}
export const pruneReports=(db:D1Database,ts:number)=>db.prepare('DELETE FROM content_reports WHERE id IN (SELECT id FROM content_reports WHERE reviewed_at IS NOT NULL AND reviewed_at<=? ORDER BY reviewed_at,id LIMIT 100)').bind(ts-REPORT_RETENTION).run();
export type ReportRow={id:number;post_id:number;comment_id:number;reporter_id:number;target_user_id:number;reason:ReportReason;detail:string;state:ReportState;created_at:number;reviewed_at:number|null;reviewed_by:number|null};
export const reportListSql="SELECT id,post_id,comment_id,reporter_id,target_user_id,reason,detail,state,created_at,reviewed_at,reviewed_by FROM content_reports";
