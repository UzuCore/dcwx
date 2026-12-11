// Local synthetic-data benchmark. Does not enumerate recipients or send messages.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {announcementAudienceSql,planCreateSql,planReviewSql,planListSql} from '../src/mail-announcements.ts';
const d=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())d.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
d.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10);WITH RECURSIVE n(x) AS(VALUES(2) UNION ALL SELECT x+1 FROM n WHERE x<5001) INSERT INTO users(id,username,email,display_name,password_hash,email_verified_at) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture',unixepoch() FROM n;INSERT INTO mail_subscriptions(user_id) SELECT id FROM users WHERE id>=2");
const audience=d.prepare(announcementAudienceSql),create=d.prepare(planCreateSql),review=d.prepare(planReviewSql),list=d.prepare(planListSql);
for(let i=0;i<100;i++)create.get('Synthetic '+i,'Service notice',1,1,1);
assert.equal(audience.get().n,5000);assert.equal(list.all().length,100);
function undo(fn){d.exec('SAVEPOINT bench');const r=fn();d.exec('ROLLBACK TO bench; RELEASE bench');return r;}
function median(fn){for(let i=0;i<20;i++)fn();const times=[];for(let i=0;i<100;i++){const start=performance.now();fn();times.push(performance.now()-start);}return times.sort((a,b)=>a-b)[50].toFixed(4);}
assert.equal(undo(()=>review.get(1,1,100,0,1)).id,100);
console.log('5000 opt-ins, 100 plans, 100-run SQLite medians: aggregate_ms='+median(()=>audience.get())+' list_ms='+median(()=>list.all())+' review_and_audit_ms='+median(()=>undo(()=>review.get(1,1,100,0,1))));
console.log('Audience plan: '+d.prepare('EXPLAIN QUERY PLAN '+announcementAudienceSql).all().map(r=>r.detail).join('; '));
// A large unrelated membership must not enlarge the audience scan.
d.exec("WITH RECURSIVE n(x) AS(VALUES(5002) UNION ALL SELECT x+1 FROM n WHERE x<100001) INSERT INTO users(id,username,email,display_name,password_hash,email_verified_at) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture',unixepoch() FROM n");
const original=d.prepare(announcementAudienceSql.replace(' CROSS JOIN ',' JOIN '));
assert.equal(original.get().n,audience.get().n);
const plan=d.prepare('EXPLAIN QUERY PLAN '+announcementAudienceSql).all().map(r=>r.detail).join('; ');
assert.match(plan,/SCAN s/);assert.match(plan,/SEARCH u USING INTEGER PRIMARY KEY/);
console.log('100000 ordinary members, 5000 opt-ins: original_join_ms='+median(()=>original.get())+' bounded_join_ms='+median(()=>audience.get())+' review_and_audit_ms='+median(()=>undo(()=>review.get(1,1,100,0,1))));
d.close();
