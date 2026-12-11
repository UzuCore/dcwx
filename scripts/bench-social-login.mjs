// Synthetic in-memory benchmark; no provider, real account, or network access.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {socialSessionSql,loginStartSql,consumeSocialSql} from '../src/social-login.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("WITH RECURSIVE n(x) AS(VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<5000) INSERT INTO users(id,username,email,display_name,password_hash,email_verified_at) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture',unixepoch() FROM n");
const hex=n=>n.toString(16).padStart(64,'0'),client='a'.repeat(64),link=db.prepare('INSERT INTO social_accounts(user_id,subject_hash,client_hash) VALUES(?,?,?)'),start=db.prepare(loginStartSql);
db.exec('BEGIN');for(let i=1;i<=5000;i++)link.run(i,hex(i),client);for(let i=1;i<=999;i++)start.get(hex(i),hex(i),client);db.exec('COMMIT');
const lookup=db.prepare("SELECT u.id FROM social_accounts a JOIN users u ON u.id=a.user_id WHERE a.subject_hash=? AND a.client_hash=? AND u.email=? AND u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL"),consume=db.prepare(consumeSocialSql),session=db.prepare(socialSessionSql);
const now=Math.floor(Date.now()/1000),args=[hex(5000),client,'qa5000@invalid.test'],stateArgs=[hex(999),hex(999),client,0,0,''];
assert.equal(lookup.get(...args).id,5000);
function undo(fn){db.exec('SAVEPOINT bench');const r=fn();db.exec('ROLLBACK TO bench; RELEASE bench');return r;}
function measure(fn){for(let i=0;i<20;i++)fn();const t=[];for(let i=0;i<100;i++){const s=performance.now();fn();t.push(performance.now()-s);}return t.sort((a,b)=>a-b)[50].toFixed(4);}
assert.equal(undo(()=>session.get(hex(10001),now+3600,...args)).user_id,5000);
assert.equal(undo(()=>consume.get(...stateArgs)).mode,'login');
const plan=db.prepare('EXPLAIN QUERY PLAN '+lookup.sourceSQL).all(...args).map(r=>r.detail).join('; ');
assert.ok(/SEARCH a USING INDEX .*subject_hash=\?/.test(plan)||/SEARCH u USING INDEX .*email=\?.*SEARCH a USING INTEGER PRIMARY KEY/.test(plan),'Expected an indexed identity lookup, not a scan');
console.log('5000 links, 999 pending, local SQLite 100-run median: indexed_lookup_ms='+measure(()=>lookup.get(...args))+' session_insert_ms='+measure(()=>undo(()=>session.get(hex(10001),now+3600,...args)))+' pending_consume_ms='+measure(()=>undo(()=>consume.get(...stateArgs)))+' pending_start_ms='+measure(()=>undo(()=>start.get(hex(1000),hex(1000),client))));
console.log('Lookup plan: '+plan);db.close();
