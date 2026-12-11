import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {visitEvent,recordVisit,pruneVisits,loadStats,loadDashboardTrend,DASHBOARD_LIMIT,activitySql,boardActivitySql,VISIT_CAP,VISIT_RETENTION,visitBucket,dayStart,kstDay,statsDays,ACTIVITY_LIMIT} from '../src/stats.ts';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const stmt=(query:string,args:any[]=[])=>({query,args,bind(...a:any[]){return stmt(query,a)},async run(){return {meta:sql.prepare(query).run(...args)}}});
 const db={prepare:stmt,batch:async(stmts:any[])=>stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))} as unknown as D1Database;
 return {sql,db};
}
const ts=dayStart(kstDay(1796973600))+900;
test('visit event only counts successful public GET; coarse timestamp dedup and KST rollover',()=>{
 const get=(method='GET',path='/',status=200,previous='',prefetch='',member=false)=>visitEvent(method,path,status,ts,previous,prefetch,member);
 assert.deepEqual(get(),{bucket:ts,guests:1,members:0,first:1});
 assert.equal(get('POST'),null);assert.equal(get('GET','/admin'),null);assert.equal(get('GET','/board/free/write'),null);assert.equal(get('GET','/board/free',403),null);
 assert.equal(get('GET','/',200,'','prefetch'),null);assert.equal(get('GET','/',200,String(ts)),null);
 assert.deepEqual(get('GET','/board/free',200,String(ts-300),'',true),{bucket:ts,guests:0,members:1,first:0});
 assert.equal(get('GET','/',200,String(dayStart(kstDay(ts))-300))?.first,1);
 assert.equal(get('GET','/',200,String(ts+300))?.first,1);
 assert.equal(get('GET','/',200,'NaN')?.first,1);
 assert.equal(statsDays('365'),7);assert.equal(statsDays('30'),30);
});
test('visit storage remains off by default, atomic cap, same-day activity and bounded retention',async()=>{
 const {sql,db}=fixture();
 const event=visitEvent('GET','/',200,ts,'','',false)!;
 await recordVisit(db,event);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM visit_buckets').get()!.n,0);
 sql.exec("UPDATE settings SET value='1' WHERE key='visit_stats_enabled'");
 await Promise.all(Array.from({length:VISIT_CAP+8},(_,i)=>recordVisit(db,{...event,guests:i%2?1:0,members:i%2?0:1,first:i%2?1:0})));
 const row=sql.prepare('SELECT guests,members,first_visits FROM visit_buckets').get()!;
 assert.equal(Number(row.guests)+Number(row.members),VISIT_CAP);assert.equal(row.first_visits,VISIT_CAP/2);
 sql.exec("UPDATE settings SET value='0' WHERE key='visit_stats_enabled'");
 await recordVisit(db,{...event,bucket:ts+300});assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM visit_buckets').get()!.n,1);
 const old=visitBucket(ts-VISIT_RETENTION)-300*306;
 const insert=sql.prepare('INSERT INTO visit_buckets VALUES (?,1,0,1)');for(let i=0;i<305;i++)insert.run(old+i*300);
 await pruneVisits(db,ts);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM visit_buckets').get()!.n,6);
 await pruneVisits(db,ts);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM visit_buckets').get()!.n,1);
 sql.close();
});
test('bounded daily and board activity includes only the selected KST range and indexed recent records',async()=>{
 const {sql,db}=fixture();
 sql.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,created_at) VALUES('qa','qa@invalid.test','QA','fixture','admin',10,?)").run(ts-600);
 const add=sql.prepare("INSERT INTO posts(board_id,author_id,title,body,created_at) VALUES(2,1,'fixture','fixture',?)");
 sql.exec('BEGIN');for(let i=0;i<ACTIVITY_LIMIT+20;i++)add.run(ts-300);sql.exec('COMMIT');
 add.run(ts-31*86400);
 sql.prepare('INSERT INTO comments(post_id,author_id,body,created_at) VALUES(1,1,?,?)').run('fixture',ts-300);
 sql.prepare('INSERT INTO visit_buckets VALUES(?,2,1,2)').run(ts);
 sql.prepare('INSERT INTO visit_buckets VALUES(?,1,0,1)').run(ts-300);
 sql.prepare('INSERT INTO visit_buckets VALUES(?,3,0,3)').run(ts-86400);
 const data=await loadStats(db,ts,7);
 assert.equal(data.hours.reduce((a,b)=>a+b,0),7);assert.equal(data.weekdays.reduce((a,b)=>a+b,0),7);assert.equal(data.rows.length,7);assert.equal(data.rows[0].first_visits,3);assert.equal(data.rows[0].users,1);assert.equal(data.rows[0].posts,ACTIVITY_LIMIT);assert.equal(data.rows[0].comments,1);assert.equal(data.rows[1].guests,3);assert.equal(data.recent.guests,3);assert.equal(data.recent.members,1);assert.deepEqual(data.limited,[false,true,false]);assert.equal(data.boards[0].n,ACTIVITY_LIMIT);
 for(const s of ['users','posts','comments'] as const){const plan=sql.prepare('EXPLAIN QUERY PLAN '+activitySql(s)).all(ts-7*86400,ts).map(x=>x.detail).join(' ');assert.match(plan,new RegExp(s+'_created_idx'));}
 const dashboard=await loadDashboardTrend(db,ts);assert.equal(dashboard.rows.length,7);assert.equal(dashboard.rows[0].posts,DASHBOARD_LIMIT);assert.deepEqual(dashboard.limited,[false,true,false]);
 assert.match(sql.prepare('EXPLAIN QUERY PLAN '+boardActivitySql).all(ts-7*86400,ts).map(x=>x.detail).join(' '),/posts_created_idx/);
 sql.close();
});
