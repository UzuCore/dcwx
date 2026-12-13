import {boardRecentQuery,boardRecentSnapshotQuery,homeQueries,type HomeConfig,type HomeRow,type BoardRecentRow} from './discovery.ts';
import {publishedStatement,publishedMenuStatement,visibleMenuRows,type SiteContent,type MenuItem} from './site-content.ts';
import {loadPageFrame,navSql} from './page-data.ts';

// Same bounded statements and permission rules as individual reads. Batch
// menu, banners, popups and feed in a single D1 transport, on one timestamp.
export async function loadHomeContent(db:D1Database,config:HomeConfig,level:number,ts:number,enabled:boolean,boardIds:readonly number[]=[]){
 const statements:D1PreparedStatement[]=enabled?[publishedStatement(db,'banner',level,ts,4),publishedStatement(db,'popup',level,ts,3),publishedMenuStatement(db,level,ts)]:[];
 const offset=statements.length;
 for(const q of homeQueries(config,level))statements.push(db.prepare(q.sql).bind(...q.args));
 const boardOffset=statements.length,boardQuery=boardRecentQuery(config,level,boardIds);
 if(boardQuery)statements.push(db.prepare(boardQuery.sql).bind(...boardQuery.args));
 const result=statements.length?await db.batch(statements):[];
 return {
  banners:enabled?result[0].results as SiteContent[]:[],
  popups:enabled?result[1].results as SiteContent[]:[],
  menus:enabled?visibleMenuRows(result[2].results as MenuItem[]):[],
  rows:result.slice(offset,boardOffset).flatMap(r=>r.results as HomeRow[]),
  boardRows:boardQuery?result[boardOffset].results as BoardRecentRow[]:[]
 };
}
// Settings, navigation and all bounded home content share one D1 batch.
// SQL switches use live settings in the same snapshot, not a global cache.
export async function loadHomeSnapshot(db:D1Database,level:number,admin:boolean,uid:number,ts:number){
 const feed=homeQueries(null,level),recent=boardRecentSnapshotQuery(level,navSql,admin,uid);
 const statements=[publishedStatement(db,'banner',level,ts,4,0,true),publishedStatement(db,'popup',level,ts,3,0,true),publishedMenuStatement(db,level,ts,true),...feed.map(q=>db.prepare(q.sql).bind(...q.args)),db.prepare(recent.sql).bind(...recent.args)];
 const frame=await loadPageFrame(db,level,admin,false,undefined,uid,statements),r=frame.extra;
 return {frame,banners:r[0].results as SiteContent[],popups:r[1].results as SiteContent[],menus:visibleMenuRows(r[2].results as MenuItem[]),rows:r.slice(3,3+feed.length).flatMap(x=>x.results as HomeRow[]),boardRows:r[3+feed.length].results as BoardRecentRow[]};
}
