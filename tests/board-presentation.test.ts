import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {presentationPermission,presentationInput,presentationListSql,presentationDetailSql,presentationAnySql,presentationGrantSql,presentationRevokeSql,presentationWriteSql} from '../src/board-presentation.ts';
import {verifyDatabase} from '../scripts/backup-verify.mjs';
const migrations=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
const sql=(f:string)=>readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8');
function fixture(before='9999'){
 const d=new DatabaseSync(':memory:');
 for(const f of migrations.filter(f=>f<before))d.exec(sql(f));
 d.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'reader','reader@invalid.test','Reader','fixture','member',2),(3,'writer','writer@invalid.test','Writer','fixture','member',2),(4,'other','other@invalid.test','Other','fixture','member',2); INSERT INTO board_groups(id,name) VALUES(50,'QA public'),(51,'QA restricted'); UPDATE board_groups SET members_only=1 WHERE id=51; INSERT INTO boards(id,slug,group_id,name,description) VALUES(50,'qa-display',50,'QA Public','Initial'),(51,'qa-other',50,'QA Other','Other'),(52,'qa-private',51,'QA Private','Private');");
 return d;
}
const grant=(d:DatabaseSync,u:number,b:number,p:string,actor=1)=>d.prepare(presentationGrantSql).get(u,b,p,actor);
const revoke=(d:DatabaseSync,u:number,b:number,p:string,actor=1)=>d.prepare(presentationRevokeSql).get(u,b,p,actor);
const get=(d:DatabaseSync,u:number,b=50)=>d.prepare(presentationDetailSql).get(u,b);
const write=(d:DatabaseSync,u:number,b=50,rev=0,description='Updated',page=30)=>d.prepare(presentationWriteSql).get(description,page,b,rev,u,description,page);
const row=(d:DatabaseSync,id=50)=>d.prepare('SELECT * FROM boards WHERE id=?').get(id)!;
test('display input accepts bounded plain text and strict integer page sizes',()=>{
 assert.deepEqual(presentationInput({description:'  hello\r\nworld ',page_size:'25'}),{description:'hello\nworld',page_size:25});
 assert.deepEqual(presentationInput({description:'',page_size:'50'}),{description:'',page_size:50});
 assert.ok(presentationInput({description:'<b>literal</b>',page_size:'10'}));
 for(const page_size of ['9','51','20.0','020',' 20','2e1',''])assert.equal(presentationInput({description:'a',page_size}),null);
 for(const description of ['x'.repeat(501),'\x00','\ud800'])assert.equal(presentationInput({description,page_size:'20'}),null);
 assert.equal(presentationPermission('write'),'write');assert.equal(presentationPermission('read'),'read');assert.equal(presentationPermission('admin'),null);
});
test('exact grants separate read and write, restrict board scope and reject nonadmins',()=>{
 const d=fixture();
 assert.equal(grant(d,2,50,'read',2),undefined);
 assert.throws(()=>grant(d,1,50,'read'),/board_presentation_grant_invalid/);
 assert.throws(()=>grant(d,2,52,'read'),/board_presentation_grant_invalid/);
 assert.ok(grant(d,2,50,'read'));assert.ok(grant(d,3,50,'write'));assert.ok(grant(d,4,51,'read'));
 assert.equal(grant(d,2,50,'read'),undefined);
 assert.equal(get(d,2)!.can_write,0);assert.equal(get(d,3)!.can_write,1);assert.equal(get(d,4),undefined);
 assert.equal(get(d,2,51),undefined);assert.equal(get(d,1),undefined);assert.equal(d.prepare(presentationListSql).all(3).length,1);assert.ok(d.prepare(presentationAnySql).get(3));
 assert.equal(write(d,2),undefined);assert.equal(write(d,3,51),undefined);assert.equal(write(d,4),undefined);
 assert.equal(revoke(d,3,50,'write',2),undefined);assert.ok(revoke(d,3,50,'write'));assert.equal(write(d,3),undefined);assert.equal(d.prepare(presentationAnySql).get(3),undefined);
 verifyDatabase(d);d.close();
});
test('delegate changes exactly two settings, increments revision and preserves existing content and policies',()=>{
 const d=fixture();d.exec("INSERT INTO posts(board_id,author_id,title,body) VALUES(50,2,'Existing','Keep'); INSERT INTO comments(post_id,author_id,body) VALUES(last_insert_rowid(),2,'Keep reply')");
 const before=row(d),posts=d.prepare('SELECT * FROM posts').all(),comments=d.prepare('SELECT * FROM comments').all();
 assert.ok(grant(d,3,50,'write'));assert.ok(write(d,3));
 assert.deepEqual({...row(d)},{...before,description:'Updated',page_size:30,presentation_revision:1});
 assert.deepEqual(d.prepare('SELECT * FROM posts').all(),posts);assert.deepEqual(d.prepare('SELECT * FROM comments').all(),comments);
 assert.equal(write(d,3,50,0,'Stale',40),undefined);
 assert.equal(write(d,3,50,1),undefined);
 d.exec("UPDATE boards SET description='Administrator' WHERE id=50");assert.equal(row(d).presentation_revision,2);assert.equal(write(d,3,50,1),undefined);
 assert.ok(write(d,3,50,2,'Current',40));assert.equal(row(d).presentation_revision,3);verifyDatabase(d);d.close();
});
test('restricted transitions revoke all display grants and reopening does not silently restore them',()=>{
 for(const [change,restore] of [
 ["UPDATE boards SET enabled=0 WHERE id=50","UPDATE boards SET enabled=1 WHERE id=50"],
 ["UPDATE boards SET read_level=2 WHERE id=50","UPDATE boards SET read_level=0 WHERE id=50"],
 ["UPDATE boards SET list_level=2 WHERE id=50","UPDATE boards SET list_level=0 WHERE id=50"],
 ["UPDATE boards SET read_cost=1 WHERE id=50","UPDATE boards SET read_cost=0 WHERE id=50"],
 ["UPDATE boards SET download_cost=1 WHERE id=50","UPDATE boards SET download_cost=0 WHERE id=50"],
 ["UPDATE boards SET secret_mode=2 WHERE id=50","UPDATE boards SET secret_mode=1 WHERE id=50"],
 ["UPDATE board_groups SET members_only=1 WHERE id=50","UPDATE board_groups SET members_only=0 WHERE id=50"]
 ]){
  const d=fixture();assert.ok(grant(d,2,50,'read'));assert.ok(grant(d,3,50,'write'));d.exec(change);
  assert.equal(get(d,2),undefined,change);assert.equal(get(d,3),undefined,change);assert.equal(d.prepare('SELECT COUNT(*) AS n FROM staff_board_presentation_grants').get()!.n,0,change);
  assert.throws(()=>grant(d,3,50,'write'),/board_presentation_grant_invalid/);
  d.exec(restore);assert.equal(get(d,3),undefined);assert.ok(grant(d,3,50,'write'));verifyDatabase(d);d.close();
 }
});
test('group relocation, member deactivation and role changes revoke grants, independent grants remain',()=>{
 const d=fixture();d.exec("INSERT INTO board_groups(id,name) VALUES(53,'Other public')");
 assert.ok(grant(d,2,50,'read'));assert.ok(grant(d,3,50,'write'));assert.ok(grant(d,3,51,'read'));assert.ok(grant(d,4,51,'read'));
 d.exec('UPDATE boards SET group_id=53 WHERE id=50');assert.equal(get(d,3),undefined);assert.ok(get(d,3,51));assert.ok(get(d,4,51));
 assert.ok(grant(d,3,50,'write'));d.exec('UPDATE users SET active=0 WHERE id=3');assert.equal(get(d,3,51),undefined);
 d.exec('UPDATE users SET active=1 WHERE id=3');assert.equal(get(d,3),undefined);
 assert.ok(grant(d,3,50,'write'));d.exec("UPDATE users SET role='admin',level=10 WHERE id=3");assert.equal(get(d,3),undefined);
 assert.ok(get(d,4,51));verifyDatabase(d);d.close();
});
test('additive migration and total 500 grant cap preserve previous data and grants',()=>{
 const d=fixture('0030');const before=d.prepare('SELECT * FROM boards ORDER BY id').all().map(r=>({...r}));
 d.exec(sql('0030_staff_board_presentation.sql'));
 assert.deepEqual(d.prepare('SELECT * FROM boards ORDER BY id').all().map(({presentation_revision,...r})=>r),before);
 d.exec("WITH RECURSIVE n(x) AS(VALUES(10) UNION ALL SELECT x+1 FROM n WHERE x<510) INSERT INTO users(id,username,email,display_name,password_hash) SELECT x,'qa'||x,'qa'||x||'@invalid.test','Synthetic','fixture' FROM n");
 for(let i=10;i<510;i++)assert.ok(grant(d,i,50,'read'));
 assert.throws(()=>grant(d,510,50,'read'),/board_presentation_grant_invalid/);assert.equal(d.prepare('SELECT COUNT(*) AS n FROM staff_board_presentation_grants').get()!.n,500);
 assert.throws(()=>d.exec("UPDATE staff_board_presentation_grants SET permission='write' WHERE user_id=10"),/board_presentation_grant_immutable/);
 assert.ok(revoke(d,10,50,'read'));assert.ok(grant(d,510,50,'read'));verifyDatabase(d);d.close();
});
