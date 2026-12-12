import {escapeHtml as e} from './security';
import {radioOptions,checkOption,form,input,area,select,button,link,table,fmtDate} from './views';
import {REPORT_REASONS,type Policy,type ReportRow,type ReportState} from './moderation';
export const reportLabels:Record<ReportState,string>={open:'대기',resolved:'처리 완료',dismissed:'기각'};
const reasons=Object.fromEntries(REPORT_REASONS);
export const reportLinks=(url:string,author:number,uid:number,admin:boolean)=>!admin&&uid&&uid!==author?'<div class="inline">'+link(url+'/report','신고·쪽지 차단','btn secondary')+'</div>':'';
export function reportForm(url:string,csrf:string){
 return '<p class="muted">현재 열람할 수 있는 다른 회원의 글 또는 댓글만 신고할 수 있습니다. 신고로 콘텐츠가 자동 삭제되거나 회원이 자동 차단되지는 않습니다. 민감한 개인정보는 입력하지 마세요.</p>'+form(url+'/report',csrf,radioOptions('신고 사유','reason',REPORT_REASONS.map(([k,v])=>[k,v]),'spam')+area('추가 설명 (선택)','detail','','maxlength="300"')+button('신고 접수'))+'<h2>개인 쪽지 차단</h2><p>이 작성자와 서로 새 쪽지를 주고받을 수 없게 합니다. 게시글 및 댓글의 열람은 그대로 유지됩니다.</p>'+form(url+'/block',csrf,button('작성자 쪽지 차단'))+link('/account/reports','내 신고 내역','btn secondary');
}
export function reportTable(rows:ReportRow[],admin:boolean){
 return table(['번호','대상','사유',...(admin?['신고자','피신고자','설명']:[]),'상태','접수일','처리일',...(admin?['관리']:[])],rows.map(r=>[e(r.id),admin?link('/admin/posts/'+r.post_id,'글 #'+r.post_id)+(r.comment_id?' · 댓글 #'+e(r.comment_id):''):'글 #'+e(r.post_id)+(r.comment_id?' · 댓글 #'+e(r.comment_id):''),e(reasons[r.reason]),...(admin?[e('#'+r.reporter_id),link('/admin/users/'+r.target_user_id,'#'+r.target_user_id),e(r.detail)]:[]),e(reportLabels[r.state]),fmtDate(r.created_at),r.reviewed_at?fmtDate(r.reviewed_at):'—',...(admin?[link('/admin/reports/'+r.id,'검토')]:[])]));
}
export function policyMarkup(policy:Policy,terms:{term:string;created_at:number}[],csrf:string){
 return form('/admin/moderation',csrf,checkOption('금지어 차단 사용','filter_enabled',policy.filter_enabled)+checkOption('반복 작성 방지 사용','spam_enabled',policy.spam_enabled)+button('정책 저장'))+
 '<p class="muted">일반 회원의 게시글·댓글 신규 작성 및 수정에 금지어를 적용합니다. 대소문자·유니코드 호환문자·기본 비가시 문자 및 연속 공백을 정규화한 부분 문자열을 비교합니다. 정규식은 사용하지 않으며 관리자, 기존 게시물, 쪽지, 회원 정보, 첨부파일에는 적용하지 않습니다. 오탐 가능성이 있습니다.</p><p class="muted">반복 작성 방지는 일반 회원의 새 글 10초, 새 댓글 5초 간격과 직전 동일 본문 120초를 검사합니다. 기존 시간당 제한도 유지됩니다. 자동 삭제 또는 계정 차단은 하지 않습니다.</p>'+
 '<h2>금지어 등록 ('+e(terms.length)+' / 100)</h2>'+form('/admin/moderation/terms',csrf,input('문자열 (2~64자)','term','','text','required maxlength="256"')+button('추가'))+table(['금지어','등록일','관리'],terms.map(t=>[e(t.term),fmtDate(t.created_at),form('/admin/moderation/terms/remove',csrf,'<input type="hidden" name="term" value="'+e(t.term)+'">'+button('삭제'))]));
}
