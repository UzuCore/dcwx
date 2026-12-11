import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
const db=new DatabaseSync(':memory:');
db.exec("CREATE TABLE point_ledger(id INTEGER PRIMARY KEY,event_key TEXT NOT NULL UNIQUE,user_id INTEGER NOT NULL); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO point_ledger SELECT i,'access:read:'||(i%500+1)||':'||i,i%500+1 FROM n");
const args=['access:read:1:100000',1];
const suffix=' WHERE event_key=? AND user_id=? LIMIT 1';
const scan=db.prepare('SELECT id FROM point_ledger NOT INDEXED'+suffix);
const indexed=db.prepare('SELECT id FROM point_ledger'+suffix);
if(JSON.stringify(scan.get(...args))!==JSON.stringify(indexed.get(...args))||!indexed.get(...args))throw Error('result mismatch');
function measure(s){for(let i=0;i<20;i++)s.get(...args);const a=[];for(let i=0;i<100;i++){const t=performance.now();s.get(...args);a.push(performance.now()-t);}a.sort((a,b)=>a-b);return {median_ms:+a[50].toFixed(4),p95_ms:+a[95].toFixed(4)};}
console.log(JSON.stringify({rows:100000,iterations:100,scan:measure(scan),indexed:measure(indexed),plan:db.prepare('EXPLAIN QUERY PLAN SELECT id FROM point_ledger'+suffix).all(...args).map(x=>x.detail)},null,2));
db.close();
