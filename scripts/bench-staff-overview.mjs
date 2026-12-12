// Reproducible local benchmark: the old and new notice list return identical first-page rows.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {boardStaffGate,staffPostListSql,staffNoticeFilters,staffNoticePageSql,staffNoticePageArgs,staffNoticePage} from '../src/community-services.ts';
const db=new DatabaseSync(':memory:');
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qaadmin','admin@invalid.test','QA admin','fixture','admin',10),(2,'qastaff','staff@invalid.test','QA staff','fixture','member',3); INSERT INTO staff_grants VALUES(2,'board',2); BEGIN");
 const insert=db.prepare("INSERT INTO posts(id,board_id,author_id,title,body,secret,pinned) VALUES(?,2,1,?,'Fixture',?,?)");
 for(let i=1;i<=10000;i++)insert.run(i,'Fixture title '+i,i%7===0?1:0,i===1?1:0);
 db.exec('COMMIT');
 const board=db.prepare('SELECT b.name FROM boards b WHERE b.id=? AND '+boardStaffGate),old=db.prepare(staffPostListSql);
 const f=staffNoticeFilters(undefined,undefined,undefined),query=staffNoticePageSql(f.mode,false),stmt=db.prepare(query),args=staffNoticePageArgs(2,2,f);
 const before=()=>({name:board.get(2,2).name,posts:old.all(2,2).map(x=>({...x}))});
 const after=()=>{const rows=stmt.all(...args);return {name:rows.find(r=>r.id===0).board_name,posts:staffNoticePage(rows).posts.map(({id,title,pinned,bulk_revision})=>({id,title,pinned,bulk_revision}))}};
 assert.deepEqual(after(),before());
 const measure=(fn)=>{const times=[];for(let i=0;i<100;i++){const t=performance.now();fn();times.push(performance.now()-t);}return times.sort((a,b)=>a-b)[50]};
 for(let i=0;i<20;i++){before();after();}
 const samples=Array.from({length:5},(_,i)=>i%2?[measure(after),measure(before)].reverse():[measure(before),measure(after)]);
 const median=i=>samples.map(s=>s[i]).sort((a,b)=>a-b)[2];
 const oldMs=median(0),newMs=median(1);
 const plans=db.prepare('EXPLAIN QUERY PLAN '+query).all(...args).map(x=>x.detail);
 assert.ok(plans.some(x=>x.includes('posts_board_recent_idx')));
 const pinned=staffNoticeFilters('pinned',undefined,undefined),pinnedSql=staffNoticePageSql(pinned.mode,false),pinnedArgs=staffNoticePageArgs(2,2,pinned);
 const pinnedPlan=db.prepare('EXPLAIN QUERY PLAN '+pinnedSql).all(...pinnedArgs).map(x=>x.detail);
 assert.ok(pinnedPlan.some(x=>x.includes('posts_board_idx')));
 assert.equal(staffNoticePage(db.prepare(pinnedSql).all(...pinnedArgs)).posts[0].id,1);
 console.log(JSON.stringify({fixturePosts:10000,rounds:5,iterationsPerRound:100,oldMs:+oldMs.toFixed(4),newMs:+newMs.toFixed(4),improvementPercent:+((1-newMs/oldMs)*100).toFixed(2),oldListD1Calls:2,newListD1Calls:1,noticeIndexes:['posts_board_recent_idx','posts_board_idx'],identicalFirstPage:true,oldestPinnedReachable:true},null,2));
}finally{db.close()}
