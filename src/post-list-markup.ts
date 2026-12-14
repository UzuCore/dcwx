import {escapeHtml as e} from './security.ts';
import {uiIcon} from './ui-icons.ts';
export const commentCount=(count:number|undefined)=>count?' <span class="comment-count" aria-label="댓글 '+e(count)+'개">+'+e(count)+'</span>':'';
export const pinMark=()=>'<span class="board-pin" role="img" aria-label="고정 공지" title="고정 공지">'+uiIcon('pin')+'</span>';
export const mobilePin=(pinned:boolean)=>pinned?'<span class="board-mobile-pin">'+pinMark()+'</span> ':'';
export const recommendationCount=(count:number,pinned=false)=>pinned?pinMark():'<span class="recommend-count'+(count>0?' positive':'')+'">'+e(count)+'</span>';
export const boardViewCount=(count:number,allowed:boolean)=>'<span class="board-view-count"'+(allowed?'':' title="조회수 집계 대상 아님"')+'><span class="board-view-label">조회 </span>'+ (allowed?e(count.toLocaleString('ko-KR')):'—')+'</span>';
export const feedTitle=(url:string,title:string,count:number)=>'<a class="feed-title" href="'+e(url)+'"><span class="feed-title-text">'+e(title)+'</span>'+commentCount(count)+'</a>';
export function postBottom(slug:string,previous?:number|null,next?:number|null){
 const url='/board/'+slug;
 const nav=(id:number|null|undefined,rel:'prev'|'next',label:string)=>id?'<a class="btn secondary" rel="'+rel+'" href="'+e(url+'/post/'+id)+'">'+label+'</a>':'';
 return '<div class="post-bottom">'+(previous||next?'<nav class="post-neighbors" aria-label="게시글 이동">'+nav(previous,'prev','이전글')+nav(next,'next','다음글')+'</nav>':'')+'<a class="btn secondary" href="'+e(url)+'">목록</a></div>';
}
