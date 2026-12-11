import {reportReason,reportListSql,REPORT_REASONS,type ReportState} from './moderation.ts';
import {escapeHtml as e} from './security.ts';
import {table,link} from './views.ts';
export const openReasonSql="SELECT reason,COUNT(*) AS n FROM content_reports WHERE state='open' GROUP BY reason";
export function reportQueue(state:ReportState,reason:string,before:number){
 if(reason&&!reportReason(reason))return null;
 return {sql:reportListSql+' WHERE state=?'+(reason?' AND reason=?':'')+' AND id<? ORDER BY id DESC LIMIT 51',args:[state,...(reason?[reason]:[]),before]};
}
export function reportSummary(rows:readonly {reason:string;n:number}[]){
 return '<h2>미처리 신고 사유별 현황</h2>'+table(['사유','대기'],REPORT_REASONS.map(([key,label])=>[link('/admin/reports?state=open&reason='+key,label),e(rows.find(r=>r.reason===key)?.n??0)]));
}
