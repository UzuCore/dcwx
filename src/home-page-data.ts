import {homeQueries,type HomeConfig,type HomeRow} from './discovery.ts';
import {publishedStatement,publishedMenuStatement,visibleMenuRows,type SiteContent,type MenuItem} from './site-content.ts';

// Same bounded statements and permission rules as individual reads. Batch
// menu, banners, popups and feed in a single D1 transport, on one timestamp.
export async function loadHomeContent(db:D1Database,config:HomeConfig,level:number,ts:number,enabled:boolean){
 const statements:D1PreparedStatement[]=enabled?[publishedStatement(db,'banner',level,ts,4),publishedStatement(db,'popup',level,ts,3),publishedMenuStatement(db,level,ts)]:[];
 const offset=statements.length;
 for(const q of homeQueries(config,level))statements.push(db.prepare(q.sql).bind(...q.args));
 const result=statements.length?await db.batch(statements):[];
 return {
  banners:enabled?result[0].results as SiteContent[]:[],
  popups:enabled?result[1].results as SiteContent[]:[],
  menus:enabled?visibleMenuRows(result[2].results as MenuItem[]):[],
  rows:result.slice(offset).flatMap(r=>r.results as HomeRow[])
 };
}
