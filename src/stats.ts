export const VISIT_SECONDS=300,VISIT_CAP=16,VISIT_RETENTION=31*86400,ACTIVITY_LIMIT=2001,DASHBOARD_LIMIT=501;
export const kstDay=(ts:number)=>Math.floor((ts+32400)/86400);
export const dayStart=(day:number)=>day*86400-32400;
export const visitBucket=(ts:number)=>Math.floor(ts/VISIT_SECONDS)*VISIT_SECONDS;
export const statsDays=(raw:string|undefined)=>raw==='30'?30:7;
export function visitEvent(method:string,path:string,status:number,ts:number,previous:string,prefetch:string,member:boolean){
 if(method!=='GET'||status!==200||/prefetch|prerender/i.test(prefetch)||!(/^(?:\/|\/search|\/faq|\/content(?:\/[a-z][a-z0-9-]{1,79})?|\/board\/[a-z][a-z0-9-]{1,39}(?:\/post\/\d+)?)$/.test(path)))return null;
 const bucket=visitBucket(ts);
 const n=/^\d{1,12}$/.test(previous)?Number(previous):-1;
 const last=Number.isSafeInteger(n)&&n>=0&&n<=bucket&&n%VISIT_SECONDS===0?n:-1;
 if(last===bucket)return null;
 return {bucket,guests:member?0:1,members:member?1:0,first:last<0||kstDay(last)!==kstDay(bucket)?1:0};
}
export type VisitEvent=NonNullable<ReturnType<typeof visitEvent>>;
export const visitSql="INSERT INTO visit_buckets(bucket,guests,members,first_visits) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM settings WHERE key='visit_stats_enabled' AND value='1') ON CONFLICT(bucket) DO UPDATE SET guests=guests+excluded.guests,members=members+excluded.members,first_visits=first_visits+excluded.first_visits WHERE guests+members<"+VISIT_CAP;
export async function recordVisit(db:D1Database,event:VisitEvent){
 await db.prepare(visitSql).bind(event.bucket,event.guests,event.members,event.first).run();
}
export const pruneVisits=(db:D1Database,ts:number)=>db.prepare('DELETE FROM visit_buckets WHERE bucket IN (SELECT bucket FROM visit_buckets WHERE bucket<? ORDER BY bucket LIMIT 300)').bind(visitBucket(ts-VISIT_RETENTION)).run();
const dailyVisits="SELECT (bucket+32400)/86400 AS day,SUM(guests) AS guests,SUM(members) AS members,SUM(first_visits) AS first_visits,SUM(CASE WHEN guests+members>="+VISIT_CAP+" THEN 1 ELSE 0 END) AS capped FROM visit_buckets WHERE bucket>=? AND bucket<=? GROUP BY day";
const periodVisits="SELECT ((bucket+32400)/3600)%24 AS hour,(((bucket+32400)/86400)+4)%7 AS weekday,SUM(guests+members) AS n FROM visit_buckets WHERE bucket>=? AND bucket<=? GROUP BY hour,weekday";
const recentVisits="SELECT COALESCE(SUM(guests),0) AS guests,COALESCE(SUM(members),0) AS members,COALESCE(SUM(CASE WHEN guests+members>="+VISIT_CAP+" THEN 1 ELSE 0 END),0) AS capped FROM visit_buckets WHERE bucket>=? AND bucket<=?";
export function activitySql(source:'users'|'posts'|'comments',limit:typeof ACTIVITY_LIMIT|typeof DASHBOARD_LIMIT=ACTIVITY_LIMIT){
 // A fixed allowlist is the only source of SQL identifiers.
 return "SELECT (created_at+32400)/86400 AS day,COUNT(*) AS n FROM (SELECT created_at FROM "+source+" WHERE created_at>=? AND created_at<=? ORDER BY created_at DESC,id DESC LIMIT "+(limit===DASHBOARD_LIMIT?DASHBOARD_LIMIT:ACTIVITY_LIMIT)+") GROUP BY day";
}
export const boardActivitySql="SELECT b.id,b.name,COUNT(*) AS n FROM (SELECT board_id FROM posts WHERE created_at>=? AND created_at<=? ORDER BY created_at DESC,id DESC LIMIT "+ACTIVITY_LIMIT+") p JOIN boards b ON b.id=p.board_id GROUP BY b.id ORDER BY n DESC,b.id LIMIT 20";
type Visits={day:number;guests:number;members:number;first_visits:number;capped:number};
type Recent={guests:number;members:number;capped:number};
type Count={day:number;n:number};
type BoardCount={id:number;name:string;n:number};
const activitySources=['users','posts','comments'] as const;
const activityAt=(counts:Count[][],day:number)=>({users:counts[0].find(x=>x.day===day)?.n??0,posts:counts[1].find(x=>x.day===day)?.n??0,comments:counts[2].find(x=>x.day===day)?.n??0});
const activityLimited=(counts:Count[][],limit:number)=>counts.map(x=>x.reduce((s,v)=>s+v.n,0)>=limit);
export function dashboardTrendStatements(db:D1Database,ts:number){
 const start=dayStart(kstDay(ts)-6);
 return activitySources.map(s=>db.prepare(activitySql(s,DASHBOARD_LIMIT)).bind(start,ts));
}
export function dashboardTrendResult(result:Pick<D1Result,'results'>[],ts:number){
 const counts=result.map(x=>x.results as Count[]);
 return {rows:Array.from({length:7},(_,i)=>{const day=kstDay(ts)-i;return {day,...activityAt(counts,day)};}),limited:activityLimited(counts,DASHBOARD_LIMIT)};
}
export async function loadDashboardTrend(db:D1Database,ts:number){
 return dashboardTrendResult(await db.batch(dashboardTrendStatements(db,ts)),ts);
}
export async function loadStats(db:D1Database,ts:number,days:7|30){
 const start=dayStart(kstDay(ts)-days+1),bucket=visitBucket(ts);
 const r=await db.batch([db.prepare(dailyVisits).bind(start,bucket),db.prepare(recentVisits).bind(bucket-2*VISIT_SECONDS,bucket),...activitySources.map(s=>db.prepare(activitySql(s)).bind(start,ts)),db.prepare(boardActivitySql).bind(start,ts),db.prepare(periodVisits).bind(start,bucket)]);
 const visits=r[0].results as Visits[],recent=(r[1].results[0] as Recent|undefined)??{guests:0,members:0,capped:0};
 const counts=r.slice(2,5).map(x=>x.results as Count[]);
 const limited=activityLimited(counts,ACTIVITY_LIMIT);
 const rows=Array.from({length:days},(_,i)=>{
  const day=kstDay(ts)-i,v=visits.find(x=>x.day===day);
  return {day,first_visits:v?.first_visits??0,guests:v?.guests??0,members:v?.members??0,capped:v?.capped??0,...activityAt(counts,day)};
 });
 const periods=r[6].results as {hour:number;weekday:number;n:number}[];
 const hours=Array.from({length:24},(_,i)=>periods.filter(x=>x.hour===i).reduce((s,x)=>s+x.n,0));
 const weekdays=Array.from({length:7},(_,i)=>periods.filter(x=>x.weekday===i).reduce((s,x)=>s+x.n,0));
 return {rows,recent,limited,boards:r[5].results as BoardCount[],hours,weekdays};
}
export type OperationStatus={maintenance_at:number;backup_verified_at:number;backup_bytes:number};
