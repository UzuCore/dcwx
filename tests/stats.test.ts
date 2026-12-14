import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {visitEvent,recordVisit,pruneVisits,loadStats,loadDashboardTrend,DASHBOARD_LIMIT,activitySql,boardActivitySql,VISIT_CAP,VISIT_RETENTION,visitBucket,dayStart,kstDay,statsDays,ACTIVITY_LIMIT,classifyVisit,currentActivity} from '../src/stats.ts';
import {presenceIp,presencePage,presenceEvent,presenceStamp,recordPresence,loadPresence,prunePresence,presenceListSql,PRESENCE_CAP} from '../src/online-presence.ts';
import {presenceMarkup} from '../src/presence-views.ts';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 const stmt=(query:string,args:any[]=[])=>({query,args,bind(...a:any[]){return stmt(query,a)},async run(){return {meta:sql.prepare(query).run(...args)}},async first(){return sql.prepare(query).get(...args)},async all(){return {results:sql.prepare(query).all(...args)}}});
 const db={prepare:stmt,batch:async(stmts:any[])=>stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))} as unknown as D1Database;
 return {sql,db};
}
const ts=dayStart(kstDay(1796973600))+900;
test('presence accepts canonical IPs and only successful safe page paths; cookie dedup is short lived',async()=>{
 assert.equal(presenceIp('192.0.2.15'),'192.0.2.15');
 assert.equal(presenceIp('2001:0DB8:0:0:0:0:0:5'),'2001:db8::5');
 for(const x of ['','999.1.1.1','127.0.0.1, 1.2.3.4','<script>','fe80::1%eth0','[::1]','1:2:3:4:5:6:7:8:9'])assert.equal(presenceIp(x),null);
 const p=(path:string,member=false,method='GET',status=200,prefetch='')=>presencePage(method,path,status,prefetch,member);
 assert.equal(p('/board/free/post/12'),'/board/free/post/12');
 assert.equal(p('/account/messages/123',true),'/account');
 assert.equal(p('/admin/users/5',true),'/admin');
 assert.equal(p('/staff/boards/1',true),'/staff');
 for(const path of ['/auth/google/callback','/password-reset','/login','/register','/download/1','/media/1','/account/messages/123','/search?q=secret','/board/free/post/1?token=a','/health'])assert.equal(p(path),null,path);
 assert.equal(p('/login',true),null);assert.equal(p('/',false,'POST'),null);assert.equal(p('/',false,'GET',403),null);assert.equal(p('/',false,'GET',200,'prefetch'),null);
 const a=presenceEvent('GET','/',200,'','192.0.2.15',null,ts)!;
 assert.equal(a.visitorKey,'g:192.0.2.15');
 const stamp=await presenceStamp(a,'');assert.match(stamp!,/^\d+\.[a-f0-9]{64}$/);
 assert.equal(await presenceStamp({...a,ts:ts+59},stamp!),null);
 assert.ok(await presenceStamp({...a,ts:ts+60},stamp!));
 assert.ok(await presenceStamp({...a,pagePath:'/board/free'},stamp!));
 assert.ok(await presenceStamp({...a,visitorKey:'m:1',userId:1},stamp!));
 assert.ok(await presenceStamp(a,(ts+10)+'.'+stamp!.split('.')[1]));
});
test('presence storage is bounded, deduplicated, expires, honors settings and hides inactive users',async()=>{
 const {sql,db}=fixture();try{
  sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@example.invalid','<Member>','fixture','member',1),(2,'other','other@example.invalid','Other','fixture','member',1)");
  const event=(ip:string,path='/',uid:number|null=null,t=ts)=>presenceEvent('GET',path,200,'',ip,uid,t)!;
  const g=event('192.0.2.1'),m=event('192.0.2.1','/board/free',1);
  await recordPresence(db,g);assert.equal((await loadPresence(db,ts)).length,0);
  sql.exec("UPDATE settings SET value='1' WHERE key='visit_stats_enabled'");
  await Promise.all([recordPresence(db,g),recordPresence(db,m),recordPresence(db,g)]);
  let rows=await loadPresence(db,ts);assert.equal(rows.length,2);assert.ok(rows.some(r=>r.user_id===null&&r.ip===g.ip));assert.ok(rows.some(r=>r.user_id===1&&r.display_name==='<Member>'));
  await recordPresence(db,event('192.0.2.1','/board/free/post/2',1,ts+1));
  await recordPresence(db,event('192.0.2.1','/',1,ts));
  rows=await loadPresence(db,ts+1);assert.equal(rows[0].page_path,'/board/free/post/2');
  await recordPresence(db,event('2001:db8::5','/search',1,ts+2));rows=await loadPresence(db,ts+2);assert.equal(rows[0].ip,'2001:db8::5');assert.equal(rows.length,2);
  await recordPresence(db,event('192.0.2.2','/',2,ts+3));sql.exec('UPDATE users SET active=0 WHERE id=2');
  assert.equal((await loadPresence(db,ts+3)).length,2);
  for(let i=3;i<70;i++)await recordPresence(db,event('192.0.2.'+i,'/',null,ts+5));
  assert.equal(sql.prepare('SELECT writes FROM online_presence_budget').get()!.writes,PRESENCE_CAP);
  assert.ok(Number(sql.prepare('SELECT COUNT(*) AS n FROM online_presence').get()!.n)<=PRESENCE_CAP);
  assert.match(sql.prepare('EXPLAIN QUERY PLAN '+presenceListSql).all(ts-300,ts).map(x=>x.detail).join(' '),/online_presence_recent_idx/);
  assert.equal((await loadPresence(db,ts+305)).length,0);
  await recordPresence(db,event('192.0.2.99','/board/free',null,ts+305));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM online_presence').get()!.n,1);
  assert.equal((await loadPresence(db,ts+305)).length,1);
  await prunePresence(db,ts+605);assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM online_presence').get()!.n,0);
  await recordPresence(db,event('192.0.2.99','/',null,ts+606));
  sql.exec("UPDATE settings SET value='0' WHERE key='visit_stats_enabled'");
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM online_presence').get()!.n,0);
  await recordPresence(db,event('192.0.2.99','/',null,ts+607));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM online_presence').get()!.n,0);
 }finally{sql.close()}
});
test('presence table escapes names and page data, with no session or query details',()=>{
 const html=presenceMarkup([{user_id:1,display_name:'<img onerror=x>',ip:'192.0.2.1',page_path:'/board/free/post/12',last_seen:ts},{user_id:null,display_name:null,ip:'2001:db8::5',page_path:'/search',last_seen:ts}]);
 assert.match(html,/최근 접속자 목록/);assert.match(html,/&lt;img onerror=x&gt;/);assert.ok(!html.includes('<img onerror=x>'));
 for(const x of ['닉네임','IP 주소','접속 페이지','마지막 활동 (KST)','192.0.2.1','2001:db8::5','/board/free/post/12','비회원'])assert.ok(html.includes(x));
});
test('coarse browser and operating system aggregates share the original visit cap and retention',async()=>{
 const {sql,db}=fixture();
 try{
  assert.deepEqual(classifyVisit('Mozilla Windows Chrome/136.0 Edg/136.0'),{browser:'edge',os:'windows'});
  assert.deepEqual(classifyVisit('Mozilla Android Chrome/136.0 SamsungBrowser/30.0'),{browser:'samsung',os:'android'});
  assert.deepEqual(classifyVisit('Mozilla iPhone FxiOS/138.0 Safari/604.1'),{browser:'firefox',os:'ios'});
  assert.deepEqual(classifyVisit('Mozilla Macintosh Chrome/136.0 OPR/110.0'),{browser:'opera',os:'mac'});
  assert.deepEqual(classifyVisit('Mozilla Linux Firefox/138.0'),{browser:'firefox',os:'linux'});
  assert.deepEqual(classifyVisit('Mozilla Macintosh Version/18.0 Safari/605.1'),{browser:'safari',os:'mac'});
  assert.deepEqual(classifyVisit(''),{browser:'other',os:'other'});
  sql.exec("UPDATE settings SET value='1' WHERE key='visit_stats_enabled'");
  sql.prepare('INSERT INTO visit_buckets(bucket,guests,members,first_visits) VALUES(?,2,0,2)').run(ts-300);
  const event=visitEvent('GET','/',200,ts,'','',false)!;
  for(let i=0;i<VISIT_CAP+3;i++)await recordVisit(db,{...event,guests:i%2,members:1-i%2},i%2?'Mozilla Android Chrome/136.0':'Mozilla Windows Chrome/136.0 Edg/136.0');
  const data=await loadStats(db,ts,7);
  assert.equal(data.browsers.find(x=>x.key==='edge')?.n,8);
  assert.equal(data.browsers.find(x=>x.key==='chrome')?.n,8);
  assert.equal(data.systems.find(x=>x.key==='windows')?.n,8);
  assert.equal(data.systems.find(x=>x.key==='android')?.n,8);
  assert.equal(data.browsers.find(x=>x.key==='unclassified')?.n,2);
  assert.equal(data.systems.find(x=>x.key==='unclassified')?.n,2);
  assert.equal(data.browsers.reduce((n,x)=>n+x.n,0),18);
  assert.deepEqual({...await currentActivity(db,ts)},{guests:8,members:8,capped:1});
  assert.deepEqual({...await currentActivity(db,ts+300)},{guests:0,members:0,capped:0});
  assert.match(sql.prepare('EXPLAIN QUERY PLAN SELECT * FROM visit_buckets WHERE bucket=?').all(ts).map(x=>x.detail).join(' '),/INTEGER PRIMARY KEY/);
 }finally{sql.close()}
});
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
 const insert=sql.prepare('INSERT INTO visit_buckets(bucket,guests,members,first_visits) VALUES (?,1,0,1)');for(let i=0;i<305;i++)insert.run(old+i*300);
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
 sql.prepare('INSERT INTO visit_buckets(bucket,guests,members,first_visits) VALUES(?,2,1,2)').run(ts);
 sql.prepare('INSERT INTO visit_buckets(bucket,guests,members,first_visits) VALUES(?,1,0,1)').run(ts-300);
 sql.prepare('INSERT INTO visit_buckets(bucket,guests,members,first_visits) VALUES(?,3,0,3)').run(ts-86400);
 const data=await loadStats(db,ts,7);
 assert.equal(data.hours.reduce((a,b)=>a+b,0),7);assert.equal(data.weekdays.reduce((a,b)=>a+b,0),7);assert.equal(data.rows.length,7);assert.equal(data.rows[0].first_visits,3);assert.equal(data.rows[0].users,1);assert.equal(data.rows[0].posts,ACTIVITY_LIMIT);assert.equal(data.rows[0].comments,1);assert.equal(data.rows[1].guests,3);assert.equal(data.recent.guests,3);assert.equal(data.recent.members,1);assert.deepEqual(data.limited,[false,true,false]);assert.equal(data.boards[0].n,ACTIVITY_LIMIT);
 for(const s of ['users','posts','comments'] as const){const plan=sql.prepare('EXPLAIN QUERY PLAN '+activitySql(s)).all(ts-7*86400,ts).map(x=>x.detail).join(' ');assert.match(plan,new RegExp(s+'_created_idx'));}
 const dashboard=await loadDashboardTrend(db,ts);assert.equal(dashboard.rows.length,7);assert.equal(dashboard.rows[0].posts,DASHBOARD_LIMIT);assert.deepEqual(dashboard.limited,[false,true,false]);
 assert.match(sql.prepare('EXPLAIN QUERY PLAN '+boardActivitySql).all(ts-7*86400,ts).map(x=>x.detail).join(' '),/posts_created_idx/);
 sql.close();
});
