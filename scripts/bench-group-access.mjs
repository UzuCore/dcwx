// Isolated navigation query comparison, no live data.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {navSql} from '../src/page-data.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','a@invalid.test','Admin','fixture','admin',10),(2,'member','m@invalid.test','Member','fixture','member',2)");
const group=db.prepare('INSERT INTO board_groups(id,name,sort_order) VALUES(?,?,?)'),board=db.prepare("INSERT INTO boards(group_id,slug,name,sort_order,list_level) VALUES(?,?,?,?,0)");
db.exec('BEGIN');for(let i=2;i<=98;i++){group.run(i,'Group '+i,i);board.run(i,'bench-'+i,'Board '+i,i);}db.exec('COMMIT');
const old=db.prepare('SELECT id,slug,group_id,name,description FROM boards WHERE enabled=1 AND list_level<=? ORDER BY sort_order,id LIMIT 100'),next=db.prepare(navSql);
assert.deepEqual(next.all(2,0,2),old.all(2));
function median(fn){for(let i=0;i<20;i++)fn();const times=[];for(let i=0;i<100;i++){const t=performance.now();fn();times.push(performance.now()-t);}return times.sort((a,b)=>a-b)[50].toFixed(4);}
const oldMs=median(()=>old.all(2)),openMs=median(()=>next.all(2,0,2));
db.exec('UPDATE board_groups SET members_only=1 WHERE id%2=0;INSERT INTO group_members(group_id,user_id) SELECT id,2 FROM board_groups WHERE members_only=1 AND id%4=0');
const visible=next.all(2,0,2);
assert.ok(visible.every(b=>b.group_id%2===1||b.group_id%4===0));
assert.ok(next.all(2,0,0).every(b=>b.group_id%2===1));
console.log('Navigation rows '+old.all(2).length+' / allowed '+visible.length+'; median 100 runs: old_ms='+oldMs+' open_ms='+openMs+' mixed_ms='+median(()=>next.all(2,0,2)));
db.close();
