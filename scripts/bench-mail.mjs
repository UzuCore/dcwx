// Local SQLite benchmark; no provider or network access.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {reserveMailSql,subscribeSql} from '../src/mail.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'member','m@invalid.test','Member','fixture','member',2);INSERT INTO email_challenges(user_id,email,token_hash,expires_at) VALUES(2,'m@invalid.test','"+'a'.repeat(64)+"',unixepoch()+900)");
db.exec("WITH RECURSIVE n(x) AS (VALUES(3) UNION ALL SELECT x+1 FROM n WHERE x<5003) INSERT INTO users(id,username,email,display_name,password_hash,email_verified_at) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture',unixepoch() FROM n");
db.exec('INSERT INTO mail_subscriptions(user_id) SELECT id FROM users WHERE id BETWEEN 3 AND 5001');
const reserve=db.prepare(reserveMailSql('verification')),args=[20,300,2,'m@invalid.test','a'.repeat(64)];
const lookup=db.prepare('SELECT user_id FROM email_challenges WHERE user_id=? AND email=? AND token_hash=? AND expires_at>unixepoch()');
const count=db.prepare('SELECT COUNT(*) AS n FROM mail_subscriptions'),subscribe=db.prepare(subscribeSql);
function measure(fn){for(let i=0;i<20;i++)fn();const t=[];for(let i=0;i<100;i++){const s=performance.now();fn();t.push(performance.now()-s);}return t.sort((a,b)=>a-b)[50].toFixed(4);}
function undo(fn){db.exec('SAVEPOINT bench');const r=fn();db.exec('ROLLBACK TO bench; RELEASE bench');return r;}
assert.ok(reserve.get(...args));assert.equal(count.get().n,4999);
console.log('Local SQLite 100-run medians: prior_code_lookup_ms='+measure(()=>lookup.get(2,args[3],args[4]))+' guarded_reservation_ms='+measure(()=>undo(()=>reserve.get(...args)))+' subscriber_count_ms='+measure(()=>count.get())+' subscribe_at_4999_ms='+measure(()=>undo(()=>subscribe.get(5002))));
assert.ok(subscribe.get(5002));assert.equal(count.get().n,5000);assert.throws(()=>subscribe.get(5003),/mail_subscription_unavailable/);
assert.equal(db.prepare('SELECT day_attempts FROM mail_usage').get().day_attempts,1);
console.log('5000 subscription cap verified; no network calls');
db.close();
