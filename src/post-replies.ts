import type {Board} from './views.ts';
import {groupGate} from './group-access.ts';
import {link} from './views.ts';
import {postReplyDepth} from './comment-privacy.ts';
export type ReplyPost={id:number;title:string;parent_post_id:number|null;secret:number};
export type ReplyLink={id:number;title:string};
export function replyEnabled(b:Pick<Board,'enabled'|'reply_enabled'|'secret_mode'|'read_cost'>,points:boolean){
 return b.enabled===1&&b.reply_enabled===1&&b.secret_mode!==2&&(b.read_cost===0||!points);
}
export function replyId(raw:string){
 if(!raw)return null;
 return /^[1-9]\d{0,15}$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):undefined;
}
const boardGate="EXISTS(SELECT 1 FROM boards b WHERE b.id=p.board_id AND b.enabled=1 AND b.reply_enabled=1 AND b.secret_mode<>2 AND b.list_level<=? AND b.read_level<=? AND "+groupGate('b.group_id','?','?=1')+" AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0'))";
export const replyParentSql="SELECT p.id,p.title FROM posts p WHERE p.id=? AND p.board_id=? AND p.deleted=0 AND p.secret=0 AND "+boardGate;
export const replyRootSql=replyParentSql+" AND "+postReplyDepth('p.id','p.board_id');
export const replyChildrenSql="SELECT p.id,p.title FROM posts p INDEXED BY posts_reply_idx WHERE p.board_id=? AND p.parent_post_id=? AND p.parent_post_id IS NOT NULL AND p.deleted=0 AND p.secret=0 AND "+boardGate+" AND EXISTS(SELECT 1 FROM posts parent WHERE parent.id=p.parent_post_id AND parent.board_id=p.board_id AND parent.deleted=0 AND parent.secret=0) ORDER BY p.id DESC LIMIT 21";
export function replyMarkup(slug:string,p:ReplyPost,root:ReplyLink|null,children:ReplyLink[],canReply:boolean){
 const base='/board/'+slug+'/post/';
 if(p.secret)return '';
 return (root?'<p class="notice">게시글 답글 · '+link(base+root.id,root.title)+'</p>':'')+(canReply?'<p>'+link('/board/'+slug+'/write?reply_to='+p.id,'게시글 답글 작성','btn secondary')+'</p>':'')+(children.length?'<h2>관련 답글</h2><ul class="post-replies">'+children.slice(0,20).map(x=>'<li>'+link(base+x.id,x.title)+'</li>').join('')+'</ul>'+(children.length>20?'<p class="muted">최근 20개 답글만 표시됩니다. 나머지는 게시판 목록에서 확인하세요.</p>':''):'');
}
