import {escapeHtml as e} from './security.ts';
import {publicGroup} from './group-access.ts';
import {publishedArchivePostGate} from './legacy-archive.ts';
import {link,table,fmtDate} from './views.ts';
import {commentCount} from './post-list-markup.ts';
export const VIEW_CAP=1000;
// Keep display and sort eligibility aligned with the actual write guard.
// Restricted and paid boards must not look like tracked zero-view boards.
export function publicViewBoard(b:{enabled:number;group_public?:number;list_level:number;read_level:number;read_cost:number},s:Record<string,string>){
 return s.post_views_enabled==='1'&&b.enabled===1&&b.group_public===1&&b.list_level===0&&b.read_level===0&&(b.read_cost===0||s.points_enabled!=='1');
}
// One coarse, short-lived last-view cookie, not a browser identifier.
export function viewEvent(post:number,ts:number,previous:string,purpose:string){
 if(!Number.isSafeInteger(post)||post<=0||!Number.isSafeInteger(ts)||ts<0||/prefetch|prerender/i.test(purpose))return null;
 const bucket=Math.floor(ts/300),value=post+'.'+bucket;
 return previous===value?null:value;
}
export const recordViewSql="UPDATE posts SET view_count=view_count+1 WHERE id=? AND board_id=? AND deleted=0 AND secret=0 AND view_count<2147483647 AND EXISTS(SELECT 1 FROM boards b WHERE b.id=posts.board_id AND b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND "+publicGroup()+" AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1')) AND EXISTS(SELECT 1 FROM settings WHERE key='post_views_enabled' AND value='1') AND EXISTS(SELECT 1 FROM post_view_quota WHERE id=1 AND (day<unixepoch()/86400 OR (day=unixepoch()/86400 AND hits<"+VIEW_CAP+")))";
export const recordView=(db:D1Database,post:number,board:number)=>db.prepare(recordViewSql).bind(post,board).run();
export const recordDownloadSql="UPDATE attachments SET download_count=download_count+1 WHERE id=? AND post_id=? AND state='active' AND download_count<2147483647 AND EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=attachments.post_id AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND b.download_level=0 AND "+publicGroup()+" AND ((b.read_cost=0 AND b.download_cost=0) OR (SELECT value FROM settings WHERE key='points_enabled')<>'1')) AND EXISTS(SELECT 1 FROM settings WHERE key='download_counts_enabled' AND value='1') AND EXISTS(SELECT 1 FROM download_count_quota WHERE id=1 AND (day<unixepoch()/86400 OR (day=unixepoch()/86400 AND hits<1000)))";
const publicGate=publicGroup()+" AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1')";
const publicActivityGate="p.deleted=0 AND p.secret=0 AND (("+publicGate.replace('b.list_level<=?','b.list_level<=actor.list_lvl').replace('b.read_level<=?','b.read_level<=actor.read_lvl')+") OR "+publishedArchivePostGate('p','b','max(1,min(actor.list_lvl,actor.read_lvl))')+")";
// Derive the same 500-candidate window's lower boundary using the existing
// covering index, then seek in descending ID order. This avoids reading and
// sorting every eligible body/author row when 21 recent results suffice.
// The materialized-ID version remains available for equivalence benchmarks.
export function latestActivitySql(comments:boolean,seek=false){
 const table=comments?'comments':'posts',alias=comments?'x':'p',index=comments?'comments_public_recent_idx':'posts_moderation_idx';
 const candidate="SELECT id FROM "+table+" INDEXED BY "+index+" WHERE deleted=0"+(comments?" AND secret=0":"");
 const actor=", actor AS (SELECT CAST(? AS INTEGER) list_lvl,CAST(? AS INTEGER) read_lvl) ";
 const projection=comments?"x.id,p.id AS post_id,p.title,b.slug,b.name AS board_name,x.created_at":"p.id,p.title,b.slug,b.name AS board_name,p.created_at,p.comment_count";
 const from=(comments?" CROSS JOIN posts p ON p.id=x.post_id":"")+" CROSS JOIN boards b ON b.id=p.board_id CROSS JOIN actor";
 const gate=(comments?"x.deleted=0 AND x.secret=0 AND ":"")+publicActivityGate;
 const suffix=" ORDER BY "+alias+".id DESC LIMIT 21";
 if(!seek)return "WITH recent AS MATERIALIZED ("+candidate+" AND id<? ORDER BY id DESC LIMIT 500)"+actor+"SELECT "+projection+" FROM recent r CROSS JOIN "+table+" "+alias+" ON "+alias+".id=r.id"+from+" WHERE "+gate+suffix;
 return "WITH input AS (SELECT CAST(? AS INTEGER) hi), boundary AS MATERIALIZED (SELECT hi,COALESCE(("+candidate+" AND id<input.hi ORDER BY id DESC LIMIT 1 OFFSET 499),-9223372036854775808) lo FROM input)"+actor+"SELECT "+projection+" FROM "+table+" "+alias+" INDEXED BY "+index+from+" WHERE "+alias+".id<(SELECT hi FROM boundary) AND "+alias+".id>=(SELECT lo FROM boundary) AND "+gate+suffix;
}
export const latestCommentsSql=latestActivitySql(true,true);
export const latestPostsSql=latestActivitySql(false,true);
export const memberPostsSql="WITH recent AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_author_idx WHERE author_id=? AND id<? ORDER BY id DESC LIMIT 500) SELECT p.id,p.title,b.slug,b.name AS board_name,p.created_at,p.comment_count FROM recent r CROSS JOIN posts p ON p.id=r.id CROSS JOIN boards b ON b.id=p.board_id WHERE "+publicGate+" ORDER BY p.id DESC LIMIT 21";
export type ActivityItem={id:number;post_id?:number;title:string;slug:string;board_name:string;created_at:number;comment_count?:number};
export function activityTable(rows:ActivityItem[]){
 return table(['게시판','게시글','날짜'],rows.map(r=>[e(r.board_name),link('/board/'+r.slug+'/post/'+(r.post_id??r.id)+(r.post_id?'?comments_after='+Math.max(0,r.id-1)+'#comment-'+r.id:''),r.title)+commentCount(r.comment_count),fmtDate(r.created_at)]),'activity');
}
export function latestActivityPage(rows:ActivityItem[],comments:boolean){
 const tabs='<div class="board-list-bar"><nav class="board-sort" aria-label="최근 활동">'+[['/latest','최근글'],['/latest-comments','최근댓글']].map(([url,label],i)=>'<a href="'+url+'"'+(comments===(i===1)?' class="btn active" aria-current="page"':' class="btn secondary"')+'>'+label+'</a>').join('')+'</nav></div>';
 return tabs+(rows.length?activityTable(rows.slice(0,20)):'<p class="muted">표시할 '+(comments?'댓글':'게시글')+'이 없습니다.</p>');
}
// Export only non-secret administrative metadata, one bounded page, no emails or hashes.
export function csvCell(value:unknown){
 let s=String(value??'').replace(/[\r\n\u0000-\u001f\u007f]/g,' ');
 if(/^\s*[=+\-@＝＋－＠]/u.test(s))s="'"+s;
 return '"'+s.replace(/"/g,'""')+'"';
}
export type ExportMember={id:number;username:string;display_name:string;role:string;level:number;active:number;created_at:number};
export function memberCsv(rows:readonly ExportMember[]){
 return '\uFEFF'+[['ID','아이디','닉네임','역할','등급','활성','가입일(KST)'].map(csvCell).join(','),...rows.map(r=>[r.id,r.username,r.display_name,r.role,r.level,r.active,fmtDate(r.created_at)].map(csvCell).join(','))].join('\r\n')+'\r\n';
}
