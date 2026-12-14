import {link} from './views.ts';

export const COMMENT_PAGE_DEFAULT=100;
export const COMMENT_PAGE_MAX=1000;
// An unpaged discussion is normally displayed in full. Retain a safety
// boundary for exceptional threads so a single read cannot exhaust D1/Worker.
export const COMMENT_UNPAGED_LIMIT=1000;
const validSize=(raw:string)=>/^\d{1,4}$/.test(raw)&&Number(raw)>=1&&Number(raw)<=COMMENT_PAGE_MAX;
export function commentPaging(s:Record<string,string>){
 const raw=s.comment_page_size??'';
 return {enabled:s.comment_paging_enabled!=='0',size:validSize(raw)?Number(raw):COMMENT_PAGE_DEFAULT};
}
export function parseCommentPaging(enabled:string,size:string,current:Record<string,string>){
 if((enabled!==''&&enabled!=='0'&&enabled!=='1')||(size!==''&&!validSize(size)))return null;
 const previous=commentPaging(current);
 return {enabled:enabled===''?previous.enabled:enabled==='1',size:size===''?previous.size:Number(size)};
}
// Read the same policy inside the detail query as in the page-frame batch.
// A missing or invalid setting takes the safe default, not an unbounded read.
const sizeSql="COALESCE((SELECT CASE WHEN length(value) BETWEEN 1 AND 4 AND value NOT GLOB '*[^0-9]*' AND CAST(value AS INTEGER) BETWEEN 1 AND "+COMMENT_PAGE_MAX+" THEN CAST(value AS INTEGER) ELSE "+COMMENT_PAGE_DEFAULT+" END FROM settings WHERE key='comment_page_size'),"+COMMENT_PAGE_DEFAULT+")";
export const commentPageLimitSql="(CASE WHEN (SELECT value FROM settings WHERE key='comment_paging_enabled')='0' THEN "+COMMENT_UNPAGED_LIMIT+" ELSE "+sizeSql+" END)+1";
export function commentPage<T extends {id:number}>(rows:T[],after:number,before:number,s:Record<string,string>,url:string){
 const policy=commentPaging(s),size=policy.enabled?policy.size:COMMENT_UNPAGED_LIMIT,back=!after&&!!before;
 const items=rows.slice(0,size);
 if(back)items.reverse();
 const hasPrev=items.length>0&&(back?rows.length>size:!!after),hasNext=items.length>0&&(back||rows.length>size);
 const prev=hasPrev?link(url+'?comments_before='+items[0].id+'#comments','이전 댓글'):'';
 const next=hasNext?link(url+'?comments_after='+items[items.length-1].id+'#comments','다음 댓글'):'';
 const reset=!items.length&&(after||before)?link(url+'#comments','처음 댓글'):'';
 return {items,nav:prev||next||reset?'<nav class="pagination" aria-label="댓글 페이지">'+prev+reset+next+'</nav>':''};
}
