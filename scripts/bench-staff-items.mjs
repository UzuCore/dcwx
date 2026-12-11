// Compare exact-scope materialization against the initial all-grants detail query.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {faqItemSql,itemListSql} from '../src/staff-item-access.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'delegate','d@invalid.test','Delegate','fixture','member',2);UPDATE settings SET value='1' WHERE key='site_content_enabled'");
const faq=db.prepare("INSERT INTO site_content(id,kind,slug,title,body,enabled,updated_by) VALUES(?,'faq',?,'FAQ','Test text',1,1)");
const poll=db.prepare("INSERT INTO polls(id,title,options,min_level,closes_at,created_by,enabled,reward_points) VALUES(?,'Poll','[\"A\",\"B\"]',1,unixepoch()+86400,1,1,0)");
const grant=db.prepare("INSERT INTO staff_item_grants(user_id,kind,item_id,permission) VALUES(2,?,?,?)");
db.exec('BEGIN');let n=0;
for(let id=1;id<=100;id++){faq.run(id,'qa-'+id);poll.run(id);for(const kind of ['faq','poll'])for(const p of ['read','write','hide'])if(n<500){grant.run(kind,id,p);n++;}}
db.exec('COMMIT');assert.equal(n,500);
const old=db.prepare(faqItemSql.replace(" AND g.kind='faq' AND g.item_id=?","")+' AND f.id=?'),next=db.prepare(faqItemSql),list=db.prepare(itemListSql);
assert.deepEqual(old.get(2,50),next.get(2,50));
const plan=db.prepare('EXPLAIN QUERY PLAN '+faqItemSql).all(2,50).map(x=>x.detail).join('; ');
assert.match(plan,/(?:user_id=\? AND kind=\? AND item_id=\?|kind=\? AND item_id=\? AND user_id=\?)/);
function median(fn){for(let i=0;i<20;i++)fn();const t=[];for(let i=0;i<100;i++){const s=performance.now();fn();t.push(performance.now()-s);}return t.sort((a,b)=>a-b)[50];}
const before=median(()=>old.get(2,50)),after=median(()=>next.get(2,50));
console.log('500 grants, '+list.all(2).length+' items, 100 runs: all_grants_detail_ms='+before.toFixed(4)+' exact_detail_ms='+after.toFixed(4)+' list_ms='+median(()=>list.all(2)).toFixed(4));
console.log('Indexed exact detail plan: '+plan);
db.close();
