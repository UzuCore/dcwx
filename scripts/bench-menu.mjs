// Bounded menu comparison with identical flat inputs, no live database.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {publishedMenu} from '../src/site-content.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa','qa@invalid.test','QA','fixture','admin',10)");
const add=db.prepare("INSERT INTO site_content(kind,slug,title,href,enabled,sort_order,updated_by) VALUES('menu',?,?,'/faq',1,?,1)");
db.exec('BEGIN');for(let i=0;i<100;i++)add.run('menu-'+i,'Menu '+i,i);db.exec('COMMIT');
let sql,args;
await publishedMenu({prepare(q){sql=q;return {bind(...a){args=a;return {all:async()=>({results:[]})};}};}},0,1800000000);
const inner=sql.match(/^WITH visible AS MATERIALIZED \((.*) ORDER BY m\.sort_order,m\.id LIMIT 100\) SELECT /)?.[1];
assert.ok(inner,'Unexpected menu SQL; update flat comparison deliberately');
const old=inner.replace('m.id,m.title,m.href,m.parent_id,m.sort_order','m.id,m.title,m.href')+' ORDER BY m.sort_order,m.id LIMIT 20';
const flat=db.prepare(old),nested=db.prepare(sql);
assert.deepEqual(nested.all(...args).map(({id,title,href})=>({id,title,href})),flat.all(...args).map(({id,title,href})=>({id,title,href})));
function median(st){const times=[];for(let i=0;i<20;i++)st.all(...args);for(let i=0;i<100;i++){const t=performance.now();st.all(...args);times.push(performance.now()-t);}return times.sort((a,b)=>a-b)[50];}
console.log('100 flat menus; 20 identical results; median 100 prepared executions');
console.log('flat_ms='+median(flat).toFixed(4)+' hierarchical_ms='+median(nested).toFixed(4));
db.exec("UPDATE site_content SET parent_id=1,revision=revision+1 WHERE id BETWEEN 2 AND 20");
const result=nested.all(...args);
assert.equal(result.length,20);assert.equal(result[0].id,1);assert.ok(result.slice(1).every(x=>x.parent_id===1));
console.log('hierarchy_ms='+median(nested).toFixed(4)+' (100 menu candidates, 20 results)');
db.close();
