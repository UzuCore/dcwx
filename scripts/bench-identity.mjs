import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
const db=new DatabaseSync(':memory:');
for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql','0005_points_moderation.sql','0006_communications.sql','0007_identity.sql'])db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50000) INSERT INTO users(id,username,email,display_name,password_hash) SELECT i,'member'||i,'member'||i||'@example.invalid','Member '||i,'fixture' FROM n; UPDATE users SET active=0,withdrawn_at=unixepoch() WHERE id%100=0");
const query='SELECT id,username,withdrawn_at FROM users';
const suffix=' WHERE withdrawn_at IS NOT NULL AND id<? ORDER BY id DESC LIMIT 51';
const base=db.prepare(query+' NOT INDEXED'+suffix),indexed=db.prepare(query+suffix);
const args=[25000];
if(JSON.stringify(base.all(...args))!==JSON.stringify(indexed.all(...args)))throw Error('Result mismatch');
function measure(s){for(let i=0;i<10;i++)s.all(...args);const a=[];for(let i=0;i<100;i++){const start=performance.now();s.all(...args);a.push(performance.now()-start)}a.sort((a,b)=>a-b);return {median_ms:+a[50].toFixed(4),p95_ms:+a[95].toFixed(4)};}
console.log(JSON.stringify({members:50000,withdrawn:500,iterations:100,rows:indexed.all(...args).length,scan:measure(base),indexed:measure(indexed),plan:db.prepare('EXPLAIN QUERY PLAN '+query+suffix).all(...args).map(x=>x.detail)},null,2));
db.close();
