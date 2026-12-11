// Local synthetic benchmark, no live data.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {presentationDetailSql,presentationListSql,presentationWriteSql} from '../src/board-presentation.ts';
const d=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())d.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
d.exec("INSERT INTO users(id,username,email,display_name,password_hash) VALUES(1,'qa1','qa1@invalid.test','Synthetic','fixture');WITH RECURSIVE n(x) AS(VALUES(2) UNION ALL SELECT x+1 FROM n WHERE x<401) INSERT INTO users(id,username,email,display_name,password_hash) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture' FROM n;WITH RECURSIVE n(x) AS(VALUES(3) UNION ALL SELECT x+1 FROM n WHERE x<100) INSERT INTO boards(id,slug,group_id,name) SELECT x,'qa'||x,1,'QA board '||x FROM n;INSERT INTO staff_board_presentation_grants SELECT 1,id,'write' FROM boards;INSERT INTO staff_board_presentation_grants SELECT id,2,'read' FROM users WHERE id>1");
const list=d.prepare(presentationListSql),detail=d.prepare(presentationDetailSql),write=d.prepare(presentationWriteSql),baseline=d.prepare('SELECT id,name,description,page_size FROM boards WHERE id=?');
assert.equal(list.all(1).length,100);assert.equal(detail.get(1,100).can_write,1);
function undo(fn){d.exec('SAVEPOINT bench');const r=fn();d.exec('ROLLBACK TO bench; RELEASE bench');return r;}
function measure(fn){for(let i=0;i<20;i++)fn();const t=[];for(let i=0;i<100;i++){const s=performance.now();fn();t.push(performance.now()-s);}return t.sort((a,b)=>a-b)[50].toFixed(4);}
const args=['Reviewed',30,100,0,1,'Reviewed',30];assert.equal(undo(()=>write.get(...args)).id,100);
console.log('100 boards, 500 grants, local 100-run median: direct_ms='+measure(()=>baseline.get(100))+' guarded_detail_ms='+measure(()=>detail.get(1,100))+' list_ms='+measure(()=>list.all(1))+' guarded_write_ms='+measure(()=>undo(()=>write.get(...args))));
const plan=d.prepare('EXPLAIN QUERY PLAN '+presentationDetailSql).all(1,100).map(r=>r.detail).join('; ');
assert.match(plan,/(?:user_id=\? AND board_id=\?|board_id=\? AND user_id=\?)/);
console.log('Detail plan: '+plan);
const prior=d.prepare(presentationDetailSql.replace(' AND g.board_id=? GROUP BY',' GROUP BY')+' AND b.id=?');
assert.deepEqual(prior.get(1,100),detail.get(1,100));
console.log('Scoped detail comparison: prior_ms='+measure(()=>prior.get(1,100))+' exact_ms='+measure(()=>detail.get(1,100)));d.close();
