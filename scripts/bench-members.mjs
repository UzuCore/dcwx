import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
const db=new DatabaseSync(':memory:');
for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql'])db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50000) INSERT INTO users(username,email,display_name,password_hash,level,active) SELECT 'bench'||i,'bench'||i||'@example.invalid','Member '||i,'fixture',CASE WHEN i%5=0 THEN 3 ELSE 2 END,CASE WHEN i%7=0 THEN 0 ELSE 1 END FROM n");
const cols='SELECT id,username,email,display_name,role,level,active,created_at FROM users WHERE active=1 AND level=2';
const boundary=db.prepare(cols+' ORDER BY id DESC LIMIT 1 OFFSET 9999').get().id;
const old=cols+' ORDER BY id DESC LIMIT 51 OFFSET 10000';
const current=cols+' AND id<? ORDER BY id DESC LIMIT 51';
const a=db.prepare(old),b=db.prepare(current);
const same=JSON.stringify(a.all())===JSON.stringify(b.all(boundary));
if(!same)throw Error('Pagination result mismatch');
function measure(s,args){for(let i=0;i<10;i++)s.all(...args);const times=[];for(let i=0;i<100;i++){const t=performance.now();s.all(...args);times.push(performance.now()-t)}times.sort((x,y)=>x-y);return {median_ms:+times[50].toFixed(4),p95_ms:+times[95].toFixed(4)}}
console.log(JSON.stringify({synthetic_members:50000,depth:10000,rows:51,iterations:100,same,offset:measure(a,[]),cursor:measure(b,[boundary]),plan:db.prepare('EXPLAIN QUERY PLAN '+current).all(boundary).map(x=>x.detail)},null,2));
db.close();
