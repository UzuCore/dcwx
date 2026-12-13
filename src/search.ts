import {accessGate} from './access-points.ts';
import {escapeLike} from './security.ts';
import {groupGate} from './group-access.ts';
import {publishedArchivePostGate} from './legacy-archive.ts';
export const SEARCH_SPAN=500;
export const SEARCH_TAKE=20;
export type SearchMode='all'|'title'|'body'|'author';
export type SearchActor={uid:number;admin:boolean;level:number};
export type SearchRow={id:number;title:string;slug:string;board_name:string;created_at:number;author_id:number;display_name:string;profile_public:number;photo_kind?:number;secret:number;readable:number};
export function searchCursor(raw:string){
 if(!/^[1-9]\d{0,15}$/.test(raw))return null;
 const n=Number(raw);return Number.isSafeInteger(n)&&n>1?n:null;
}
export function searchStart(maxId:number){
 if(!Number.isSafeInteger(maxId)||maxId<1)return 1;
 return Math.min(Number.MAX_SAFE_INTEGER,Math.ceil(maxId/SEARCH_SPAN)*SEARCH_SPAN+1);
}
export function searchWindow(before:number){
 return {before,low:Math.max(1,before-SEARCH_SPAN)};
}
export function searchNext(before:number,rows:SearchRow[]){
 const low=searchWindow(before).low;
 if(rows.length>SEARCH_TAKE)return rows[SEARCH_TAKE-1].id;
 return low>1?low:null;
}
export function searchQuery(actor:SearchActor,query:string,mode:SearchMode,before:number|null,board='',filters:{category?:string;since?:number}={}){
 const w=before===null?null:searchWindow(before),pattern='%'+escapeLike(query)+'%';
 // The actor is resolved by server-side authentication. Specialize the
 // already-equivalent admin/non-admin predicates, keeping the full archive
 // gate before matching a non-admin's body. A disabled board surviving the
 // non-admin WHERE clause has necessarily passed that same archive gate.
 const archiveGate=actor.admin?'':publishedArchivePostGate('p','b','max(1,actor.lvl)');
 const normalRead='(b.read_level<=actor.lvl AND '+accessGate('read','actor.uid','0')+')';
 const normalVisible='(b.search_enabled=1 AND b.list_level<=actor.lvl AND (p.secret=0 OR p.author_id=actor.uid) AND '+groupGate('b.group_id','actor.uid','0')+')';
 const readable=actor.admin?'1':'CASE WHEN b.enabled=0 OR '+normalRead+' THEN 1 ELSE 0 END';
 const visible=actor.admin?'1':'(CASE WHEN b.enabled=1 THEN '+normalVisible+' ELSE '+archiveGate+' END)';
 const body=actor.admin?"p.body LIKE ? ESCAPE '\\'":"CASE WHEN ("+normalRead+" OR "+archiveGate+") THEN p.body LIKE ? ESCAPE '\\' ELSE 0 END";
 const title="p.title LIKE ? ESCAPE '\\'";
 const author="CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END";
 const match=mode==='author'?author+" LIKE ? ESCAPE '\\'":mode==='title'?title:mode==='body'?body:"("+title+" OR "+body+")";
 // Derive the first window from the current maximum in SQL, so the result
 // and frame's max-ID lookup can run in the same D1 batch. Fixed cursor
 // windows retain the existing explicit integer bounds.
 const bounds=w?"":", search_max AS MATERIALIZED (SELECT COALESCE(MAX(id),0) AS n FROM posts), search_bounds AS MATERIALIZED (SELECT CASE WHEN n BETWEEN 1 AND "+Number.MAX_SAFE_INTEGER+" THEN MIN("+Number.MAX_SAFE_INTEGER+",((n-1)/"+SEARCH_SPAN+"+1)*"+SEARCH_SPAN+"+1) ELSE 1 END AS upper_id FROM search_max)";
 const range=w?"p.id>=? AND p.id<?":"p.id>=MAX(1,(SELECT upper_id FROM search_bounds)-"+SEARCH_SPAN+") AND p.id<(SELECT upper_id FROM search_bounds)";
 // On unscoped scans evaluate board/actor predicates before author lookups.
 // Board-scoped and author searches retain the optimizer's original join
 // ordering: forcing that order increased measured D1 rows_read for both.
 const from=board||mode==='author'?'posts p NOT INDEXED JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=p.author_id CROSS JOIN actor':'posts p NOT INDEXED CROSS JOIN boards b ON b.id=p.board_id CROSS JOIN actor CROSS JOIN users u ON u.id=p.author_id';
 const sql="WITH actor AS (SELECT CAST(? AS INTEGER) uid,CAST(? AS INTEGER) admin,CAST(? AS INTEGER) lvl)"+bounds+" SELECT p.id,p.title,b.slug,b.name AS board_name,p.created_at,p.author_id,"+author+" AS display_name,u.profile_public*u.active AS profile_public,COALESCE((SELECT kind FROM public_author_photos f WHERE f.user_id=u.id),0) AS photo_kind,p.secret,"+readable+" AS readable FROM "+from+" WHERE "+range+" AND p.deleted=0 AND "+visible+(board?" AND b.slug=?":"")+(filters.category?" AND p.category=?":"")+(filters.since?" AND p.created_at>=?":"")+" AND "+match+" ORDER BY p.id DESC LIMIT "+(SEARCH_TAKE+1);
 const args=[actor.uid,actor.admin?1:0,actor.level,...(w?[w.low,w.before]:[]),...(board?[board]:[]),...(filters.category?[filters.category]:[]),...(filters.since?[filters.since]:[]),...(mode==='all'?[pattern,pattern]:[pattern])];
 return {sql,args};
}
export async function searchPosts(db:D1Database,actor:SearchActor,query:string,mode:SearchMode,before:number,board='',filters:{category?:string;since?:number}={}){
 const {sql,args}=searchQuery(actor,query,mode,before,board,filters);
 return (await db.prepare(sql).bind(...args).all<SearchRow>()).results;
}
