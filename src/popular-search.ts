import {escapeHtml as e} from './security.ts';
import {link} from './views.ts';
export const SEARCH_DAILY_CAP=1000;
export function approvedTerm(raw:string){
 const term=raw.normalize('NFC').trim().toLowerCase().replace(/ +/g,' ');
 return Array.from(term).length>=2&&term.length<=40&&/^[\p{L}\p{N}][\p{L}\p{N} -]*$/u.test(term)&&/\p{L}/u.test(term)&&!/[0-9]{7}/.test(term)?term:null;
}
export type PopularTerm={id:number;term:string;enabled:number;hits:number};
export const popularSql="SELECT t.id,t.term,t.enabled,COALESCE(SUM(h.hits),0) AS hits FROM search_terms t LEFT JOIN search_term_hits h ON h.term_id=t.id AND h.day BETWEEN ? AND ? WHERE t.enabled=1 GROUP BY t.id HAVING hits>0 ORDER BY hits DESC,t.term LIMIT 10";
export const termAdminSql="SELECT t.id,t.term,t.enabled,COALESCE(SUM(h.hits),0) AS hits FROM search_terms t LEFT JOIN search_term_hits h ON h.term_id=t.id AND h.day BETWEEN ? AND ? GROUP BY t.id ORDER BY t.id LIMIT 100";
export const recordSearchSql="INSERT INTO search_term_hits(term_id,day,slot,hits) SELECT t.id,?,?,1 FROM search_terms t WHERE t.term=? AND t.enabled=1 AND t.id<>? AND EXISTS(SELECT 1 FROM settings WHERE key='popular_search_enabled' AND value='1') AND EXISTS(SELECT 1 FROM search_daily_quota WHERE id=1 AND (day<? OR (day=? AND hits<"+SEARCH_DAILY_CAP+"))) ON CONFLICT(term_id,slot) DO UPDATE SET hits=CASE WHEN excluded.day>day THEN 1 ELSE hits+1 END,day=excluded.day WHERE excluded.day>=day RETURNING term_id";
export const searchDay=(ts:number)=>Math.floor(ts/86400);
// Existing approved-term write and the display read share one transport.
// D1 batches are ordered and atomic; the displayed counts include this hit.
// The caller keeps the previous best-effort failure handling.
export async function recordAndReadPopular(db:D1Database,term:string,previous:number,ts:number,readDay=searchDay(ts)){
 const d=searchDay(ts);
 const result=await db.batch([db.prepare(recordSearchSql).bind(d,d%30,term,previous,d,d),db.prepare(popularSql).bind(readDay-6,readDay)]);
 return {hit:(result[0].results[0] as {term_id:number}|undefined)??null,rows:result[1].results as PopularTerm[]};
}
export function previousSearch(raw:string,ts:number){
 const m=/^([1-9]\d{0,15})\.(\d{1,12})$/.exec(raw);
 return m&&Number.isSafeInteger(Number(m[1]))&&Number(m[2])===Math.floor(ts/300)?Number(m[1]):0;
}
export function popularMarkup(rows:PopularTerm[]){
 return rows.length?'<section class="popular-search"><h2>인기 검색어</h2><p class="muted">운영자가 등록한 공개 검색어의 최근 7일 집계입니다. 실제 전체 검색 순위는 아닙니다.</p><div class="inline">'+rows.map(r=>link('/search?'+new URLSearchParams({q:r.term}),r.term,'btn secondary')).join('')+'</div></section>':'';
}
export const prunePopular=(db:D1Database,ts:number)=>db.prepare("DELETE FROM search_term_hits WHERE (term_id,slot) IN (SELECT term_id,slot FROM search_term_hits WHERE day<? ORDER BY day,term_id LIMIT 100)").bind(searchDay(ts)-29).run();
