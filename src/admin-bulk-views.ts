import {escapeHtml as e} from './security.ts';
import {form,select,button,link,table} from './views.ts';
import {BULK_LIMIT,BULK_TTL,boardPermissions,type BulkAction,type BulkRow,type BulkSnapshot,type PermissionBoard} from './admin-bulk.ts';
export const bulkLabels:Record<BulkAction,string>={trash:'휴지통 이동',restore:'복원',pin:'공지 설정',unpin:'공지 해제',move:'선택 이동'};
export const bulkCheckbox=(id:number,allowed:boolean)=>allowed?'<input type="checkbox" name="bulk_'+e(id)+'" value="1" aria-label="게시글 '+e(id)+' 선택">':'—';
export function bulkControls(markup:string,csrf:string,trash:boolean){
 const actions=trash?[['restore',bulkLabels.restore]]:([['','작업 선택'],['trash',bulkLabels.trash],['pin',bulkLabels.pin],['unpin',bulkLabels.unpin],['move',bulkLabels.move]]);
 return selectionForm(csrf,markup+'<div class="toolbar">'+select('선택한 글 일괄 작업','action',actions as [string,string][],trash?'restore':'')+button('선택 항목 확인')+'</div><p class="muted">한 번에 최대 '+BULK_LIMIT+'개. 확인 화면을 거쳐 모두 적용하거나 모두 취소합니다. 영구 삭제는 제공하지 않습니다.</p>',false);
}
const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+e(name)+'" value="'+e(value)+'">';
const selectionBar='<div class="bulk-select-bar"><label class="bulk-select-all"><input type="checkbox" data-bulk-all> 현재 페이지 전체 선택</label><span data-bulk-count aria-live="polite">0개 선택</span></div>';
function selectionForm(csrf:string,markup:string,board:boolean){
 return '<form method="post" action="/admin/posts/bulk/preview" data-bulk-select data-bulk-limit="'+BULK_LIMIT+'">'+hidden('csrf',csrf)+(board?hidden('return_board',1):'')+selectionBar+markup+'</form><script src="/board-bulk.js?v=2" defer></script>';
}
export function boardBulkControls(markup:string,csrf:string){
 return selectionForm(csrf,markup+'<div class="board-bulk-actions"><span class="muted">최대 '+BULK_LIMIT+'개 선택</span><button type="submit" name="action" value="trash" class="btn secondary">선택 삭제</button><button type="submit" name="action" value="move" class="btn secondary">선택 이동</button></div>',true);
}
export function bulkDestinationForm(rows:BulkRow[],destinations:{id:number;name:string}[],csrf:string,back:string,returnBoard:boolean){
 return '<p class="muted">선택한 '+e(rows.length)+'개 게시글을 이동할 게시판을 선택하세요. 원본·댓글·첨부파일은 보존합니다.</p>'+table(['게시판','제목'],rows.map(r=>[e(r.board_name),e(r.title)]))+
 (destinations.length?form('/admin/posts/bulk/preview',csrf,hidden('action','move')+hidden('return_board',returnBoard?1:0)+rows.map(r=>hidden('bulk_'+r.id,1)).join('')+select('대상 게시판','target_id',destinations.map(b=>[b.id,b.name]),destinations[0].id)+button('이동 확인')):'<p class="notice">선택한 글 모두를 이동할 수 있는 게시판이 없습니다. 현재 게시판의 열람·비밀글·첨부 권한을 확인하세요.</p>')+link(back,'취소하고 목록으로','btn secondary');
}
export function bulkReview(rows:BulkRow[],snapshot:BulkSnapshot[],action:BulkAction,csrf:string,request:string,issued:number,mac:string,target?:{id:number;name:string},back='/admin/posts',returnBoard=false){
 const warning=action==='move'?'대상 게시판: '+target?.name+' · 댓글 및 첨부파일을 보존하며 기존 분류와 공지 고정은 해제됩니다.':action==='trash'?'기존 7일 복원 기간이 시작됩니다. 이후 첨부파일은 기존 예약 정리 대상입니다.':action==='restore'?'원래 게시판에 복원하며 현재 게시판 권한이 적용됩니다.':'게시글 본문·첨부파일·권한·포인트는 변경하지 않습니다.';
 return '<p class="notice">'+e(bulkLabels[action])+' · '+e(rows.length)+'개 게시글</p><p>'+e(warning)+'</p>'+table(['번호','게시판','제목','현재 상태'],rows.map(r=>[e(r.id),e(r.board_name),link('/admin/posts/'+r.id,r.title),r.deleted?'휴지통':r.pinned?'공지':'일반글']))+
 form('/admin/posts/bulk/apply',csrf,hidden('action',action)+hidden('snapshot',JSON.stringify(snapshot))+hidden('request_id',request)+hidden('issued_at',issued)+hidden('review_mac',mac)+hidden('target_id',target?.id??0)+hidden('return_board',returnBoard?1:0)+'<label><input type="checkbox" name="confirm" value="1" required> 위 '+e(rows.length)+'개에 적용할 작업을 확인했습니다.</label>'+button(bulkLabels[action]+' 실행'))+
 '<p class="muted">확인 유효시간 '+e(BULK_TTL/60)+'분. 선택한 글이 수정되거나 게시판·삭제·공지·비밀글 상태가 달라지거나 복원 기간이 지나면 전체 요청을 취소합니다. 같은 요청은 한 번만 적용됩니다.</p>'+link(back,'취소하고 목록으로','btn secondary');
}
export function permissionMarkup(boards:PermissionBoard[],level:number,points:boolean,more:boolean,before:number){
 const opts:[number,string][]=Array.from({length:11},(_,n)=>[n,n===0?'비회원':n===10?'관리자':n+'등급 회원']);
 const selectLevel='<form method="get" action="/admin/permissions">'+select('비교할 권한 수준','level',opts,level)+button('조회')+'</form>';
 const cell=(allowed:boolean)=>allowed?'<span class="state-on">허용</span>':'<span class="state-off">제한</span>';
 return selectLevel+'<p class="muted">현재 게시판 설정에 따른 기본 권한입니다. 활성 회원을 가정하며 비밀글 소유자·포인트 승인·글 소유권·첨부 개수 및 비용 한도·게시물 삭제 상태는 별도로 검사합니다. 관리자 역할은 10등급으로 표시됩니다. 이 화면은 설정을 변경하지 않습니다.</p>'+
 table(['게시판','운영','목록','읽기','쓰기','댓글','다운로드','첨부 등록','비밀글','열람/파일 포인트'],boards.map(b=>{
  const a=boardPermissions(b,level);
  return [link('/admin/boards/'+b.id,b.name),b.enabled?'사용':'중지',cell(a.list),cell(a.read),cell(a.write),cell(a.comment),cell(a.download),cell(a.upload),e(['미사용','선택','강제'][b.secret_mode]??'알 수 없음'),points&&level!==10?e(b.read_cost)+' / '+e(b.download_cost)+' P':'미적용'];
 }))+'<div class="pagination">'+(before?link('/admin/permissions?level='+level,'처음'):'')+(more&&boards.length?link('/admin/permissions?level='+level+'&after='+boards[boards.length-1].id,'다음'):'')+'</div>'+link('/admin/boards','게시판별 설정','btn secondary');
}
