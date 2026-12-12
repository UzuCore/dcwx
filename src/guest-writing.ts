import {escapeHtml as e,validPassword} from './security.ts';
import {input} from './views.ts';
export const GUEST_AUTHOR=-1;
export type GuestFields={guest_name:string;guest_password_hash:string};
export type GuestBoard={enabled:number;list_level:number;read_level:number;read_cost:number;secret_mode:number;guest_write:number;guest_comment:number;comments_enabled:number};
export function guestAllowed(b:GuestBoard,kind:'write'|'comment',pointsEnabled:boolean){
 return b.enabled===1&&b.list_level===0&&b.read_level===0&&(!pointsEnabled||b.read_cost===0)&&(kind==='write'?b.guest_write===1&&b.secret_mode!==2:b.guest_comment===1&&b.comments_enabled===1);
}
export function guestName(raw:string){
 const s=raw.trim();return s.length>=1&&Array.from(s).length<=40&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s)?s:null;
}
export const guestPassword=(raw:string)=>validPassword(raw);
export function guestCredentials(name='',create=true){
 return (create?input('비회원 이름','guest_name',name,'text','required maxlength="40" autocomplete="nickname"'):'')+input('글 비밀번호','guest_password','','password','required minlength="8" maxlength="128" autocomplete="'+(create?'new-password':'current-password')+'"')+(create?'<p class="muted">글 비밀번호로 이 글만 수정·삭제할 수 있습니다. 회원 비밀번호와 다른 값을 사용하세요.</p>':'');
}
// Aliases are fixed SQL identifiers supplied by trusted source code.
export function guestGate(kind:'write'|'comment',b='b'){
 return b+'.enabled=1 AND '+b+'.list_level=0 AND '+b+'.read_level=0 AND '+b+'.guest_'+kind+'=1 AND EXISTS(SELECT 1 FROM board_groups gg WHERE gg.id='+b+'.group_id AND gg.members_only=0) AND ('+b+".read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0')"+(kind==='write'?' AND '+b+'.secret_mode<>2':' AND '+b+'.comments_enabled=1');
}
export const guestAuthorLabel=(name:string)=>e(name)+' <span class="muted">(비회원)</span>';
