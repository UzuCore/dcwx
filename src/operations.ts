export const TRASH_SECONDS=7*24*60*60;
export const POINT_CAP=1000000000;
export function signedPoints(value:string|undefined,min=-1000,max=1000,fallback=0){
 if(!value||! /^-?\d{1,10}$/.test(value))return fallback;
 const n=Number(value);return Number.isSafeInteger(n)&&n>=min&&n<=max?n:fallback;
}
export function pointMessage(delta:number){return delta===0?'0 P':(delta>0?'+':'')+delta.toLocaleString('ko-KR')+' P';}
export function writeFailure(err:unknown){
 const m=String(err);
 if(m.includes('point_insufficient'))return '포인트가 부족합니다. 작성이 취소되었습니다.';
 if(m.includes('point_expiry_limit'))return '포인트 만료 정산 대기량이 많습니다. 정산 후 다시 시도하세요.';
 if(m.includes('point_cap'))return '포인트 보유 한도에 도달했습니다.';
 if(m.includes('point_member'))return '포인트 대상 회원을 확인하세요.';
 if(m.includes('comment_parent'))return '답글을 작성할 수 없는 댓글입니다.';
 if(m.includes('comment_forbidden'))return '댓글 작성 권한이 변경되었습니다.';
 if(m.includes('post_forbidden')||m.includes('post_secret_policy'))return '게시글 작성 권한 또는 공개 범위 설정이 변경되었습니다.';
 if(m.includes('post_move_policy'))return '이동하면 기존 열람 권한 또는 비밀글 정책이 달라집니다. 동일하거나 더 제한적인 게시판을 선택하세요.';
 if(m.includes('post_move_pending'))return '진행 중인 파일 업로드가 있습니다.';
 if(m.includes('post_move_files'))return '대상 게시판의 첨부 제한과 맞지 않습니다.';
 if(m.includes('trash_expired'))return '휴지통 복원 기간이 지났습니다.';
 return null;
}
