import {escapeHtml as e} from './security.ts';
import {publicGroup} from './group-access.ts';
// Public-only RSS, never actor-dependent. Paid or secret content and private
// groups are excluded even for administrators reading the feed.
const gate="b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND "+publicGroup()+" AND (b.read_cost=0 OR NOT EXISTS(SELECT 1 FROM settings WHERE key='points_enabled' AND value='1'))";
export const rssBoardSql="SELECT b.id,b.name,b.slug FROM boards b WHERE b.slug=? AND "+gate;
export const rssPostsSql=(board:boolean)=>"SELECT p.id,p.title,substr(p.body,1,2000) AS body,p.created_at,b.slug FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.deleted=0 AND p.secret=0 AND "+gate+(board?" AND b.id=?":"")+" ORDER BY p.id DESC LIMIT 30";
export type FeedPost={id:number;title:string;body:string;created_at:number;slug:string};
const xml=(s:unknown)=>e(String(s??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,''));
export function renderRss(origin:string,title:string,path:string,posts:FeedPost[]){
 const item=posts.map(p=>{
  const url=origin+'/board/'+encodeURIComponent(p.slug)+'/post/'+p.id;
  return '<item><title>'+xml(p.title)+'</title><link>'+xml(url)+'</link><guid isPermaLink="true">'+xml(url)+'</guid><description>'+xml(xml(p.body))+'</description><pubDate>'+new Date(p.created_at*1000).toUTCString()+'</pubDate></item>';
 }).join('');
 return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>'+xml(title)+'</title><link>'+xml(origin+path)+'</link><description>'+xml(title+' 최신 게시글')+'</description><language>ko</language>'+item+'</channel></rss>';
}
export function shareTools(url:string){
 return '<div class="inline" data-share-path="'+e(url)+'"><button type="button" class="btn secondary" data-share>공유</button><button type="button" class="btn secondary" data-copy-link>주소 복사</button><span role="status" class="muted" data-share-status></span></div><script src="/share.js?v=1" defer></script>';
}
