// Isolated dev.230 comparison: no D1, R2, network or production data.
// Compare the old and replacement index on the same 120,000-row fixture.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
import {boardPageSnapshotQuery,initialBoardListQuery} from '../src/board-list.ts';
import {hex} from '../src/security.ts';
const baselineRef='d0522c8';
const priorSource=execFileSync('git',['show',baselineRef+':src/board-list.ts'],{encoding:'utf8'}).replace(/from '(\.\/[^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,new URL('../src/',import.meta.url)).href));
const prior=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(priorSource)).toString('base64'));
const migration='0063_chronological_covering_index.sql';
const defaults={order:'latest',mode:'all',q:'',category:'',page:1,cursor:''};
const cases=[
 ['initial',{},true],['first',{}],['page19',{page:19}],['page20',{page:20}],['page50',{page:50}],['deep',{page:500}],
 ['dense',{category:'even',page:500}],['dense20',{category:'even',page:20}],['rare',{category:'rare',page:500}],['missing',{category:'missing',page:500}],
 ['title',{mode:'title',q:'Needle title',page:3}],['body',{mode:'body',q:'Rare body',page:3}],['all',{q:'Rare body',page:3}],
 ['cursor',{cursor:'n.0.1700100000.120000'}],['popular',{order:'popular',page:3}],['comments',{order:'comments',page:3}]
];
const actors=[[0,false,0],[2,false,2],[10,true,1]];
const med=xs=>+xs.slice().sort((a,b)=>a-b)[Math.floor(xs.length/2)].toFixed(4);
const db=new DatabaseSync(':memory:');
function size(){const page=db.prepare('PRAGMA page_size').get().page_size;return (db.prepare('PRAGMA page_count').get().page_count-db.prepare('PRAGMA freelist_count').get().freelist_count)*page;}
function indexSize(){try{return db.prepare("SELECT sum(pgsize) AS bytes FROM dbstat WHERE name='posts_board_chrono_idx'").get().bytes}catch{return null}}
function writeProbe(){
 const times=[];
 for(let i=0;i<9;i++){
  const t=performance.now();db.exec("BEGIN; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000) INSERT INTO posts(id,board_id,author_id,title,body,category,created_at) SELECT 300000+i,2,1,'write fixture','body','write',1700000000+i FROM n;UPDATE posts SET category='changed' WHERE id BETWEEN 300001 AND 301000;UPDATE posts SET deleted=1 WHERE id BETWEEN 300001 AND 301000;ROLLBACK;");times.push(performance.now()-t);
 }
 assert.equal(db.prepare('SELECT count(*) AS n FROM posts WHERE id>=300001').get().n,0);
 return med(times);
}
function query(module,actor,options,initial){return initial?module.initialBoardListQuery('free',...actor):module.boardPageSnapshotQuery('free',...actor,{...defaults,...options})}
const current={boardPageSnapshotQuery,initialBoardListQuery};
let checks=0;
function probe(stage,expected){
 const result=new Map();
 for(const [label,options,initial] of cases){
  for(const actor of actors){
   const a=query(prior,actor,options,initial),b=query(current,actor,options,initial);
   const pa=db.prepare(a.sql),pb=db.prepare(b.sql),key=label+':'+actor[2],rows=pa.all(...a.args);
   assert.deepEqual(pb.all(...b.args),rows,key);
   if(expected)assert.deepEqual(rows,expected.get(key),key+' after migration');
   result.set(key,rows);checks++;
   if(actor[2]!==0)continue;
   const ta=[],tb=[];
   for(let i=0;i<15;i++)for(const k of i%2?[0,1]:[1,0]){const t=performance.now();if(k)pb.all(...b.args);else pa.all(...a.args);(k?tb:ta).push(performance.now()-t);}
   const plan=db.prepare('EXPLAIN QUERY PLAN '+b.sql).all(...b.args).map(x=>x.detail).filter(x=>String(x).includes('posts_board_chrono_idx'));
   console.log(JSON.stringify({stage,label,rows:rows.length,priorMs:med(ta),currentMs:med(tb),plan}));
  }
 }
 return result;
}
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')&&f<migration).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@invalid.test','Fixture','!fixture','admin',10),(2,'member','member@invalid.test','Member','!fixture','member',2);UPDATE boards SET page_size=50 WHERE id=2;BEGIN;WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<120000) INSERT INTO posts(id,board_id,author_id,title,body,category,pinned,secret,created_at) SELECT i*2,2,CASE WHEN i%509=0 THEN 1 WHEN i%5=0 THEN 2 ELSE 1 END,CASE WHEN i%127=0 THEN 'Needle title ' ELSE 'Title ' END||i,CASE WHEN i%301=0 THEN 'Rare body ' ELSE 'ordinary body ' END||printf('%01024d',i),CASE WHEN i%101=0 THEN 'rare' WHEN i%2=0 THEN 'even' ELSE 'odd' END,i%509=0,i%41=0,1700000000+(i*7919)%210000 FROM n;COMMIT;UPDATE posts SET deleted=1 WHERE id%194=0");
 // Synthetic release only. Authorization triggers are exercised in the
 // existing legacy suite; this fixture cannot touch any persistent DB.
 db.exec("PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;DROP TRIGGER legacy_live_release_activate;DROP TRIGGER legacy_service_board_policy_guard;INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES('fixture','free',2,'public','{}','[]');INSERT INTO legacy_live_releases(source,actor_id) VALUES('fixture',1);UPDATE posts SET author_id=999999 WHERE id IN (240000,239998,239996,120000,1018)");
 const beforeWrite=writeProbe(),beforeSize=size(),beforeIndex=indexSize();
 const before=probe('old-index',null);
 const beforeCount=db.prepare('SELECT count(*) AS n,sum(deleted) AS deleted FROM posts').get();
 const started=performance.now();
 db.exec(readFileSync(new URL('../migrations/'+migration,import.meta.url),'utf8'));
 const migrationMs=+(performance.now()-started).toFixed(2);
 const afterIndex=indexSize(),afterSize=size(),afterWrite=writeProbe();
 probe('replacement-index',before);
 assert.deepEqual(db.prepare('SELECT count(*) AS n,sum(deleted) AS deleted FROM posts').get(),beforeCount);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 console.log(JSON.stringify({checks,fixturePosts:120000,writeProbeRows:1000,writeBeforeMs:beforeWrite,writeAfterMs:afterWrite,beforeSize,afterSize,beforeIndex,afterIndex,migrationMs,integrity:'ok'}));
}finally{db.close()}
const oldHex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
for(const len of [0,16,32,256]){
 const b=Uint8Array.from({length:len},(_,i)=>i);
 assert.equal(hex(b),oldHex(b));
 if(!len)continue;
 const old=[],next=[];
 for(let i=0;i<15;i++)for(const k of i%2?[0,1]:[1,0]){
  const fn=k?hex:oldHex,start=performance.now();let n=0;
  for(let j=0;j<10000;j++)n+=fn(b).length;
  assert.equal(n,len*20000);(k?next:old).push(performance.now()-start);
 }
 console.log(JSON.stringify({hexBytes:len,loops:10000,priorMs:med(old),currentMs:med(next)}));
}
