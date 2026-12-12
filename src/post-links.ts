import {escapeHtml as e} from './security.ts';
import {input} from './views.ts';
import {accessGate} from './access-points.ts';
import {groupGate} from './group-access.ts';
export type PostLinks={link_1:string;link_2:string;link_1_hits:number;link_2_hits:number};
export type LinkSlot=1|2;
export const LINK_DAILY_CAP=1000;
export function linkUrl(raw:string){
 const v=raw.trim();
 if(!v)return '';
 if(v.length>2048||!/^https?:\/\//i.test(v)||/[\u0000-\u0020\u007f\\]/.test(v))return null;
 try{const url=new URL(v);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&url.hostname&&url.href.length<=2048?url.href:null}catch{return null}
}
export function linkValues(fields:Record<string,string>,previous?:PostLinks){
 const a=linkUrl(fields.link_1??previous?.link_1??''),b=linkUrl(fields.link_2??previous?.link_2??'');
 return a===null||b===null?null:{link_1:a,link_2:b};
}
export const linkFields=(p?:PostLinks)=>input('관련 링크 1 (선택)','link_1',p?.link_1||'','url','maxlength="2048" placeholder="https://"')+input('관련 링크 2 (선택)','link_2',p?.link_2||'','url','maxlength="2048" placeholder="https://"');
export function linkMarkup(p:PostLinks,path:string){
 const links=([1,2] as const).filter(n=>p['link_'+n as 'link_1'|'link_2']);
 return links.length?'<dl class="post-extra post-links">'+links.map(n=>{
  const url=p['link_'+n as 'link_1'|'link_2'],hits=p['link_'+n+'_hits' as 'link_1_hits'|'link_2_hits'];
  return '<div><dt>관련 링크 '+n+'</dt><dd><a href="'+e(path+'/link/'+n)+'" rel="noreferrer nofollow ugc">'+e(url)+'</a> <span class="muted">· 클릭 '+e(hits)+'</span></dd></div>';
 }).join('')+'</dl>':'';
}
export const linkSlot=(raw:string):LinkSlot|null=>raw==='1'?1:raw==='2'?2:null;
export const linkReadSql=(slot:LinkSlot)=>"WITH actor AS (SELECT ? uid,? admin,? lvl) SELECT p.id,b.id AS board_id,p.link_"+slot+" AS url FROM posts p JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE p.id=? AND b.slug=? AND p.deleted=0 AND p.link_"+slot+"<>'' AND (actor.admin=1 OR (b.enabled=1 AND b.list_level<=actor.lvl AND b.read_level<=actor.lvl AND (p.secret=0 OR p.author_id=actor.uid))) AND "+groupGate()+" AND "+accessGate('read');
// Count only accepted GET requests; failures/quotas never block navigation.
export function linkEvent(post:number,slot:LinkSlot,ts:number,previous:string,purpose:string){
 const key=post+':'+slot+':'+Math.floor(ts/300);
 return previous===key||/prefetch|prerender/i.test(purpose)?null:key;
}
export const recordLinkSql=(slot:LinkSlot)=>"UPDATE posts SET link_"+slot+"_hits=link_"+slot+"_hits+1 WHERE id=? AND board_id=? AND deleted=0 AND link_"+slot+"=? AND link_"+slot+"_hits<2147483647 AND EXISTS(SELECT 1 FROM post_link_quota WHERE id=1 AND (day<unixepoch()/86400 OR (day=unixepoch()/86400 AND hits<"+LINK_DAILY_CAP+")))";
export const recordLink=(db:D1Database,id:number,board:number,slot:LinkSlot,url:string)=>db.prepare(recordLinkSql(slot)).bind(id,board,url).run();
