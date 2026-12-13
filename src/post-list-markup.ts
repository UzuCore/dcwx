import {escapeHtml as e} from './security.ts';
import {uiIcon} from './ui-icons.ts';
export const commentCount=(count:number|undefined)=>count?' <span class="comment-count" aria-label="댓글 '+e(count)+'개">+'+e(count)+'</span>':'';
export const pinMark=()=>'<span class="board-pin" role="img" aria-label="고정 공지" title="고정 공지">'+uiIcon('pin')+'</span>';
export const recommendationCount=(count:number,pinned=false)=>pinned?pinMark():'<span class="recommend-count'+(count>0?' positive':'')+'">'+e(count)+'</span>';
export const feedTitle=(url:string,title:string,count:number)=>'<a class="feed-title" href="'+e(url)+'"><span class="feed-title-text">'+e(title)+'</span>'+commentCount(count)+'</a>';
