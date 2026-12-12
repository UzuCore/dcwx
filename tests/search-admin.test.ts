import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {searchQuery,searchCursor,searchStart,searchNext,searchWindow,SEARCH_SPAN,type SearchRow} from '../src/search.ts';
import {auditQuery,auditAction,countSql,displayCount} from '../src/admin.ts';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2),(2,'reader','reader@example.invalid','Reader','fixture','member',2),(3,'admin','admin@example.invalid','Admin','fixture','admin',10);INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(3,'locked',1,'Locked',0,3),(4,'hidden',1,'Hidden',3,3),(5,'paid',1,'Paid',0,0),(6,'disabled',1,'Disabled',0,0);UPDATE boards SET enabled=0 WHERE id=6;UPDATE boards SET read_cost=5 WHERE id=5");
 db.exec("INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(1,2,1,'Public title','Needle abc%def',0),(2,2,1,'Private title','Needle',1),(3,3,3,'Restricted title','Needle',0),(4,4,3,'Hidden title','Needle',0),(5,5,3,'Paid title','Needle',0),(6,6,3,'Disabled title','Needle',0),(7,2,1,'Deleted title','Needle',0);UPDATE posts SET deleted=1 WHERE id=7;UPDATE settings SET value='1' WHERE key='points_enabled'");
 return db;
}
const actor={uid:2,admin:false,level:2};
function search(db:DatabaseSync,viewer=actor,q='Needle',mode:'all'|'title'|'body'|'author'='all',before=501,board=''){
 const x=searchQuery(viewer,q,mode,before,board);return db.prepare(x.sql).all(...x.args) as unknown as SearchRow[];
}
test('bounded cursor and pagination',()=>{
 assert.equal(searchStart(0),1);assert.equal(searchStart(500),501);assert.equal(searchStart(501),1001);
 assert.deepEqual(searchWindow(1501),{before:1501,low:1001});assert.equal(searchWindow(2).low,1);
 for(const raw of ['0','1','-5','1e5','Infinity','9999999999999999','abc','1.2'])assert.equal(searchCursor(raw),null);
 assert.equal(searchCursor('501'),501);assert.equal(searchNext(1001,[]),501);assert.equal(searchNext(501,[]),null);
 const db=fixture();db.exec("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<42) INSERT INTO posts(id,board_id,author_id,title,body) SELECT 800+i,2,1,'Pager','pager needle' FROM n");
 let cursor:number|null=searchStart(842);const found:number[]=[];
 while(cursor){const rows=search(db,actor,'pager needle','body',cursor);found.push(...rows.slice(0,20).map(r=>r.id));const next=searchNext(cursor,rows);assert.ok(next===null||next<cursor);cursor=next;}
 assert.equal(found.length,42);assert.equal(new Set(found).size,42);assert.equal(found[0],842);assert.equal(found.at(-1),801);
 db.close();
});
test('search title and content are permission separated; paid access applies to content only',()=>{
 const db=fixture();
 assert.deepEqual(search(db).map(x=>x.id),[1]);
 assert.deepEqual(search(db,{uid:0,admin:false,level:0}).map(x=>x.id),[1]);
 assert.deepEqual(search(db,{uid:1,admin:false,level:2}).map(x=>x.id),[2,1]);
 assert.deepEqual(search(db,{uid:3,admin:true,level:10}).map(x=>x.id),[6,5,4,3,2,1]);
 assert.deepEqual(search(db,actor,'title','title').map(x=>[x.id,x.readable]),[[5,0],[3,0],[1,1]]);
 assert.deepEqual(search(db,actor,'Needle','body',501,'hidden'),[]);
 assert.deepEqual(search(db,actor,'abc%def','body').map(x=>x.id),[1]);
 assert.deepEqual(search(db,actor,'abc_def','body'),[]);
 db.exec("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) VALUES(2,'credit','adjustment',10,'test',10);INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) VALUES(2,'access:read:2:5','adjustment',-5,'test',5)");
 assert.deepEqual(search(db).map(x=>x.id),[5,1]);db.exec("UPDATE boards SET read_level=3 WHERE id=5");
 assert.deepEqual(search(db).map(x=>x.id),[1]);db.close();
});
test('search plan uses bounded primary-key range',()=>{
 const db=fixture(),x=searchQuery(actor,'Needle','all',501);
 const plan=db.prepare('EXPLAIN QUERY PLAN '+x.sql).all(...x.args).map(r=>String(r.detail)).join(' ');
 assert.match(plan,/SEARCH p USING INTEGER PRIMARY KEY \(rowid>\? AND rowid<\?\)/);assert.ok(!plan.includes('SCAN p'));db.close();
});
test('board-scoped search never bypasses gates',()=>{
 const db=fixture(),slug=String(db.prepare('SELECT slug FROM boards WHERE id=2').get()!.slug);
 try{
  assert.deepEqual(search(db,actor,'Needle','all',501,slug).map(x=>x.id),[1]);
  assert.deepEqual(search(db,actor,'Needle','body',501,'locked'),[]);
  assert.deepEqual(search(db,actor,'title','title',501,'locked').map(x=>[x.id,x.readable]),[[3,0]]);
  assert.deepEqual(search(db,actor,'title','title',501,'hidden'),[]);
  assert.deepEqual(search(db,actor,'title','title',501,'nonexistent'),[]);
 }finally{db.close()}
});
test('audit exact action index and cursor ordering; capped dashboard records',()=>{
 const db=fixture();
 db.exec("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1050) INSERT INTO audit_log(actor_id,action,target) SELECT 3,CASE WHEN i%2=0 THEN 'board.update' ELSE 'member.update' END,CAST(i AS TEXT) FROM n");
 assert.equal(auditAction('board.update'),'board.update');assert.equal(auditAction('%'), '');assert.equal(auditAction('x'.repeat(65)),'');
 const q=auditQuery('board.update',0,0),first=db.prepare(q.sql).all(...q.args);
 assert.equal(first.length,101);assert.equal(first[0].id,1050);
 const n=auditQuery('board.update',Number(first[99].id),0),next=db.prepare(n.sql).all(...n.args);assert.equal(next[0].id,850);
 const back=auditQuery('board.update',0,850),prev=db.prepare(back.sql).all(...back.args);assert.deepEqual(prev.slice(0,100).reverse().map(x=>x.id),first.slice(0,100).map(x=>x.id));
 const plan=db.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(r=>r.detail).join(' ');assert.match(plan,/audit_action_cursor_idx/);
 db.exec("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1050) INSERT INTO posts(board_id,author_id,title,body) SELECT 2,1,'bulk','bulk' FROM n");
 const counts=db.prepare(countSql).get()!;assert.equal(counts.posts,1001);assert.equal(displayCount(1001),'1,000+');assert.equal(displayCount(42),'42');db.close();
});
