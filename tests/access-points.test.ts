import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {accessGate,accessPrice,purchaseAccess} from '../src/access-points.ts';
import {boardOptions} from '../src/community.ts';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2),(2,'reader','reader@example.invalid','Reader','fixture','member',2),(3,'admin','admin@example.invalid','Admin','fixture','admin',10),(4,'other','other@example.invalid','Other','fixture','member',2);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'test','body'),(2,2,1,'second','body');INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(3,2,1,'private','body',1);INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state) VALUES(1,1,'fixture','qa.txt',10,'active');");
 sql.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET read_cost=10,download_cost=5 WHERE id=2;INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) VALUES(2,'fixture-credit','adjustment',20,'fixture',20)");
 const db={prepare:(q:string)=>({bind:(...args:any[])=>({first:async()=>sql.prepare(q).get(...args)??null})})} as unknown as D1Database;
 const balance=(uid=2)=>sql.prepare('SELECT point_balance AS v FROM users WHERE id=?').get(uid)!.v;
 const gate=(kind:'read'|'download',uid=2,id=1,admin=0)=>sql.prepare("WITH actor AS (SELECT ? uid,? admin) SELECT "+accessGate(kind)+" AS v FROM posts p JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE p.id=?").get(uid,admin,id)!.v;
 return {sql,db,balance,gate};
}
test('access prices have safe bounds and legacy board defaults',()=>{
 assert.equal(accessPrice('1000'),1000);for(const s of ['0','-1','1.5','1001','1e2','01','abc'])assert.equal(accessPrice(s),0);
 assert.equal(boardOptions({}).read_cost,0);assert.equal(boardOptions({read_cost:'30',download_cost:'10'}).download_cost,10);
});
test('read and download approval debit once, with current permission and price',async()=>{
 const {sql,db,balance,gate}=fixture();
 assert.equal(gate('read'),0);assert.equal(gate('download'),0);
 assert.equal(gate('read',1),1);assert.equal(gate('read',3,1,1),1);
 assert.equal(await purchaseAccess(db,'download',2,1,2,5),false);
 assert.equal(await purchaseAccess(db,'read',2,1,2,9),false);
 assert.equal(await purchaseAccess(db,'read',2,3,2,10),false);
 assert.equal(await purchaseAccess(db,'read',1,1,2,10),false);
 assert.equal(await purchaseAccess(db,'read',3,1,2,10),false);
 assert.equal(balance(),20);
 const results=await Promise.all([purchaseAccess(db,'read',2,1,2,10),purchaseAccess(db,'read',2,1,2,10)]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(balance(),10);
 assert.equal(gate('read'),1);assert.equal(gate('read',4),0);
 assert.equal(await purchaseAccess(db,'download',2,1,2,5),true);
 assert.equal(await purchaseAccess(db,'download',2,1,2,5),false);assert.equal(balance(),5);
 await assert.rejects(purchaseAccess(db,'read',2,2,2,10),/point_insufficient/);
 assert.equal(balance(),5);assert.equal(gate('read',2,2),0);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM point_ledger WHERE event_key LIKE 'access:%'").get()!.n,2);
 sql.exec('UPDATE boards SET read_cost=999,download_cost=999 WHERE id=2');
 assert.equal(gate('read'),1);assert.equal(gate('download'),1);assert.equal(balance(),5);
 sql.close();
});
test('inactive members, no files, missing access and disabled points are fail-safe',async()=>{
 const {sql,db,balance,gate}=fixture();
 sql.exec('UPDATE users SET active=0 WHERE id=2');
 assert.equal(await purchaseAccess(db,'read',2,1,2,10),false);
 sql.exec('UPDATE users SET active=1 WHERE id=2;UPDATE boards SET read_level=3 WHERE id=2');
 assert.equal(await purchaseAccess(db,'read',2,1,2,10),false);
 sql.exec("UPDATE boards SET read_level=0,read_cost=0 WHERE id=2;UPDATE attachments SET state='deleting'");
 assert.equal(await purchaseAccess(db,'download',2,1,2,5),false);
 sql.exec("UPDATE attachments SET state='active';UPDATE settings SET value='0' WHERE key='points_enabled'");
 assert.equal(gate('download'),1);assert.equal(await purchaseAccess(db,'download',2,1,2,5),false);assert.equal(balance(),20);
 sql.close();
});
test('copy and move cannot lower access fees',()=>{
 const {sql}=fixture();
 sql.exec("INSERT INTO boards(id,slug,group_id,name) VALUES(3,'other',1,'Other')");
 assert.throws(()=>sql.exec('UPDATE posts SET board_id=3 WHERE id=1'),/post_move_policy/);
 assert.throws(()=>sql.exec("INSERT INTO posts(board_id,author_id,title,body,copied_from,copy_request) SELECT 3,3,title,body,id,'copy' FROM posts WHERE id=1"),/post_copy_policy/);
 sql.exec('UPDATE boards SET read_cost=10,download_cost=5 WHERE id=3;UPDATE posts SET board_id=3 WHERE id=1');
 assert.equal(sql.prepare('SELECT board_id FROM posts WHERE id=1').get()!.board_id,3);sql.close();
});
