import {escapeHtml as e,validSlug} from './security.ts';
import {publicGroup} from './group-access.ts';
export const kinds=['menu','banner','popup','faq','page'] as const;
export type ContentKind=typeof kinds[number];
export const kindLabels:Record<ContentKind,string>={menu:'메뉴',banner:'배너',popup:'팝업',faq:'FAQ',page:'콘텐츠'};
export type SiteContent={id:number;kind:ContentKind;slug:string;title:string;body:string;body_html?:string|null;parent_id?:number|null;href:string;enabled:number;min_level:number;sort_order:number;starts_at:number;ends_at:number;updated_by:number;revision:number;updated_at:number};
export type ContentInput=Pick<SiteContent,'kind'|'slug'|'title'|'body'|'href'|'enabled'|'min_level'|'sort_order'|'starts_at'|'ends_at'> & {parent_id:number|null};
export const contentKind=(s:string):s is ContentKind=>(kinds as readonly string[]).includes(s);
export const contentHref=(s:string)=>s===''||s==='/'||s==='/faq'||s==='/content'||s==='/search'||/^\/(?:board|content)\/[a-z][a-z0-9-]{1,39}$/.test(s);
export function localDate(ts:number){return ts?new Date((ts+32400)*1000).toISOString().slice(0,16):'';}
export function parseLocalDate(raw:string){
 if(!raw)return 0;
 if(!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw))return null;
 const ts=Date.parse(raw+':00+09:00')/1000;
 return Number.isSafeInteger(ts)&&ts>0&&localDate(ts)===raw?ts:null;
}
function bounded(raw:string,min:number,max:number){
 if(!/^\d{1,4}$/.test(raw))return null;
 const n=Number(raw);return n>=min&&n<=max?n:null;
}
export function contentInput(fields:Record<string,string>,kind:ContentKind,slug?:string):ContentInput|null{
 const s=slug??(fields.slug||'').trim(),title=(fields.title||'').trim(),body=(fields.body||'').trim(),href=(fields.href||'').trim();
 const start=parseLocalDate(fields.starts_at||''),end=parseLocalDate(fields.ends_at||''),level=bounded(fields.min_level??'0',0,10),sort=bounded(fields.sort_order??'0',0,9999);
 if(!validSlug(s)||!title||title.length>120||body.length>(kind==='page'?20000:kind==='faq'?8000:2000)||!contentHref(href)||!['0','1'].includes(fields.enabled||'0')||start===null||end===null||(end!==0&&end<=start)||level===null||sort===null)return null;
 const rawParent=fields.parent_id||'0',parent=Number(rawParent);
 if(!/^\d{1,16}$/.test(rawParent)||!Number.isSafeInteger(parent)||(kind!=='menu'&&parent!==0))return null;
 if(kind==='menu'&&!href)return null;
 if((kind==='page'||kind==='faq')&&!body)return null;
 return {kind,slug:s,title,body:kind==='menu'?'':body,href:kind==='faq'||kind==='page'?'':href,enabled:fields.enabled==='1'?1:0,min_level:level,sort_order:sort,starts_at:start,ends_at:end,parent_id:parent||null};
}
// Public display uses explicit time and level predicates, including for administrators.
const active="enabled=1 AND min_level<=? AND (starts_at=0 OR starts_at<=?) AND (ends_at=0 OR ends_at>?)";
const siteContentSwitch="(SELECT value FROM settings WHERE key='site_content_enabled')='1' AND ";
export function publishedStatement(db:D1Database,kind:ContentKind,level:number,ts:number,take:number,offset=0,homeOnly=false){
 return db.prepare("SELECT * FROM site_content WHERE "+(homeOnly?siteContentSwitch:"")+"kind=? AND "+active+" AND (href NOT LIKE '/board/%' OR EXISTS(SELECT 1 FROM boards b WHERE b.slug=substr(site_content.href,8) AND b.enabled=1 AND "+publicGroup()+")) ORDER BY sort_order,id LIMIT ? OFFSET ?").bind(kind,level,ts,ts,Math.min(100,Math.max(1,take)),Math.min(100,Math.max(0,offset)));
}
export async function published(db:D1Database,kind:ContentKind,level:number,ts:number,take:number,offset=0){
 return (await publishedStatement(db,kind,level,ts,take,offset).all<SiteContent>()).results;
}
export async function publishedPageLinks(db:D1Database,level:number,ts:number){
 return (await db.prepare("SELECT slug,title FROM site_content WHERE kind='page' AND "+active+" ORDER BY sort_order,id LIMIT 100").bind(level,ts,ts).all<{slug:string;title:string}>()).results;
}
export async function publishedPage(db:D1Database,slug:string,level:number,ts:number){
 return db.prepare("SELECT * FROM site_content WHERE kind='page' AND slug=? AND "+active).bind(slug,level,ts,ts).first<SiteContent>();
}
// Query only titles/links, not full bodies, for global navigation.
export type MenuItem={id:number;title:string;href:string;parent_id:number|null};
export function publishedMenuStatement(db:D1Database,level:number,ts:number,homeOnly=false){
 return db.prepare("WITH visible AS MATERIALIZED (SELECT m.id,m.title,m.href,m.parent_id,m.sort_order FROM site_content m WHERE "+(homeOnly?siteContentSwitch:"")+"m.kind='menu' AND m.enabled=1 AND m.min_level<=? AND (m.starts_at=0 OR m.starts_at<=?) AND (m.ends_at=0 OR m.ends_at>?) AND (m.href IN ('/','/faq','/content','/search') OR (m.href LIKE '/board/%' AND EXISTS(SELECT 1 FROM boards b WHERE b.slug=substr(m.href,8) AND b.enabled=1 AND b.list_level<=? AND "+publicGroup()+")) OR (m.href LIKE '/content/%' AND EXISTS(SELECT 1 FROM site_content p WHERE p.kind='page' AND p.slug=substr(m.href,10) AND p.enabled=1 AND p.min_level<=? AND (p.starts_at=0 OR p.starts_at<=?) AND (p.ends_at=0 OR p.ends_at>?)))) ORDER BY m.sort_order,m.id LIMIT 100) SELECT m.id,m.title,m.href,m.parent_id FROM visible m LEFT JOIN visible p ON p.id=m.parent_id AND p.parent_id IS NULL WHERE m.parent_id IS NULL OR p.id IS NOT NULL ORDER BY COALESCE(p.sort_order,m.sort_order),COALESCE(p.id,m.id),m.parent_id IS NOT NULL,m.sort_order,m.id LIMIT 20").bind(level,ts,ts,level,level,ts,ts);
}
export const visibleMenuRows=(rows:MenuItem[])=>rows.filter(m=>contentHref(m.href));
export async function publishedMenu(db:D1Database,level:number,ts:number){
 return visibleMenuRows((await publishedMenuStatement(db,level,ts).all<MenuItem>()).results);
}
export function homePromotions(banners:SiteContent[],popup:SiteContent|SiteContent[]|undefined){
 const popups=(Array.isArray(popup)?popup:popup?[popup]:[]).slice(0,3);
 const card=(b:SiteContent)=>'<strong>'+e(b.title)+'</strong>'+(b.body?'<p>'+e(b.body)+'</p>':'')+(b.href&&contentHref(b.href)?'<a class="btn secondary" href="'+e(b.href)+'">자세히 보기</a>':'');
 return (banners.length?'<section class="site-banners" aria-label="안내 배너">'+banners.map(b=>'<div class="card site-banner">'+card(b)+'</div>').join('')+'</section>':'')+(popups.length?popups.map(p=>'<dialog class="site-popup" aria-label="'+e(p.title)+'" data-popup-key="'+p.id+'-'+p.revision+'">'+card(p)+'<form method="dialog"><button>닫기</button></form></dialog>').join('')+'<script src="/site-popup.js?v=2" defer></script>':'');
}
