import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {selectedPosts,decodeSnapshot,bulkAction,signBulkReview,validBulkReview,previewBulk,bulkDestinations,executeBulk,pruneBulk,BULK_RETENTION,BULK_LIMIT,BULK_SNAPSHOT_BYTES,boardPermissions,permissionLevel,type BulkSnapshot,type PermissionBoard} from '../src/admin-bulk.ts';
import {boardBulkControls,bulkControls,bulkCheckbox} from '../src/admin-bulk-views.ts';
test('bulk list labels remain compact without removing the enforced selection limit',()=>{
 for(const html of [boardBulkControls(bulkCheckbox(1,true),'fixture'),bulkControls(bulkCheckbox(1,true),'fixture',false),bulkControls(bulkCheckbox(1,true),'fixture',true)]){
  assert.match(html,/> 전체선택<\/label>/);assert.match(html,/data-bulk-limit="50"/);
  assert.ok(!html.includes('현재 페이지 전체 선택')&&!html.includes('최대 50개')&&!html.includes('한 번에 최대'));
  assert.match(html,/data-bulk-count/);assert.match(html,/name="bulk_1"/);
 }
});
const ts=()=>Math.floor(Date.now()/1000);
const key=(n:number)=>n.toString(16).padStart(64,'0');
function fixture(last='0062_bulk_full_page.sql'){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')&&f<=last).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level,active) VALUES(1,'qa_admin','a@example.invalid','QA','fixture','admin',10,1),(2,'qa_member','m@example.invalid','QA member','fixture','member',2,1),(3,'qa_inactive','i@example.invalid','QA inactive','fixture','admin',10,0);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,2,'one','first body'),(2,2,2,'two','second body');INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(3,2,2,'secret','secret body',1);INSERT INTO comments(id,post_id,author_id,body) VALUES(1,1,2,'comment');INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,2,'qa-bulk-file','file',4);UPDATE attachments SET state='active'");
 const stmt=(query:string,args:any[]=[])=>({bind(...a:any[]){return stmt(query,a)},async first(){return sql.prepare(query).get(...args)??null},async all(){return {results:sql.prepare(query).all(...args)}},async run(){return {meta:sql.prepare(query).run(...args)}}});
 const db={prepare:stmt} as unknown as D1Database;
 return {sql,db};
}
test('bulk selections and serialized snapshots are bounded and strictly validated',()=>{
 const a:BulkSnapshot=[1,2,0,0,0,100,0,0];
 assert.deepEqual(selectedPosts({bulk_5:'1',bulk_2:'1',action:'trash'}),[2,5]);
 for(const x of [{},{bulk_0:'1'},{bulk_1:'0'},{bulk_01:'1'},{bulk_9007199254740992:'1'},Object.fromEntries(Array.from({length:BULK_LIMIT+1},(_,i)=>['bulk_'+(i+1),'1']))])assert.equal(selectedPosts(x),null);
 assert.deepEqual(decodeSnapshot(JSON.stringify([a])),[a]);
 const full=Array.from({length:50},(_,i)=>[Number.MAX_SAFE_INTEGER-i,Number.MAX_SAFE_INTEGER,0,0,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,0,Number.MAX_SAFE_INTEGER]);
 assert.equal(BULK_LIMIT,50);assert.equal(decodeSnapshot(JSON.stringify(full))?.length,50);
 assert.equal(selectedPosts(Object.fromEntries(full.map(x=>['bulk_'+x[0],'1'])))?.length,50);
 for(const raw of ['{}','[]','null','[null]','bad',' '.repeat(BULK_SNAPSHOT_BYTES+1),JSON.stringify([...full,[1,2,0,0,0,1,0,0]]),JSON.stringify([a,a]),JSON.stringify([[...a.slice(0,7)]]),JSON.stringify([[1,2,2,0,0,100,0,0]]),JSON.stringify([[1,2,0,0,0,100,0,-1]])])assert.equal(decodeSnapshot(raw),null);
 assert.equal(bulkAction('trash'),'trash');assert.equal(bulkAction('delete'),null);
});
test('review signature binds exact action, selected rows, actor, request and issue time',async()=>{
 const a:BulkSnapshot[]=[[1,2,0,0,0,100,0,0]],now=ts(),session=key(91),request=key(92);
 const mac=await signBulkReview(session,1,'trash',a,now,request);
 assert.match(mac,/^[a-f0-9]{64}$/);
 assert.equal(await validBulkReview(session,1,'trash',a,now,request,mac,now),true);
 assert.equal(await validBulkReview(key(93),1,'trash',a,now,request,mac,now),false);
 assert.equal(await validBulkReview(session,2,'trash',a,now,request,mac,now),false);
 assert.equal(await validBulkReview(session,1,'pin',a,now,request,mac,now),false);
 assert.equal(await validBulkReview(session,1,'trash',[[2,2,0,0,0,100,0,0]],now,request,mac,now),false);
 assert.equal(await validBulkReview(session,1,'trash',a,now-1,request,mac,now),false);
 assert.equal(await validBulkReview(session,1,'trash',a,now,key(94),mac,now),false);
 assert.equal(await validBulkReview(session,1,'trash',a,now,request,mac,now+600),false);
 assert.equal(await validBulkReview(session,1,'trash',a,now,request,mac,now-6),false);
 assert.equal(await validBulkReview(session,1,'trash',a,now,request,'bad',now),false);
});
test('bulk post states, audit, existing attachment retention and idempotency are atomic',async()=>{
 const {sql,db}=fixture();try{
  const before=await previewBulk(db,[2,1],'pin',ts());assert.ok(before);assert.equal(before.rows.length,2);
  assert.equal(await previewBulk(db,[1,3],'pin',ts()),null);
  assert.equal(await previewBulk(db,[1,999],'trash',ts()),null);
  assert.equal(await executeBulk(db,1,'pin',before.snapshot,ts(),key(1)),true);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE pinned=1').get()!.n,2);
  await assert.rejects(executeBulk(db,1,'pin',before.snapshot,ts(),key(1)),/bulk_unavailable/);
  const unpin=await previewBulk(db,[1,2],'unpin',ts());assert.ok(unpin);
  assert.equal(await executeBulk(db,1,'unpin',unpin.snapshot,ts(),key(2)),true);
  const trash=await previewBulk(db,[1,2],'trash',ts());assert.ok(trash);
  const result=await Promise.allSettled([executeBulk(db,1,'trash',trash.snapshot,ts(),key(3)),executeBulk(db,1,'trash',trash.snapshot,ts(),key(4))]);
  assert.equal(result.filter(x=>x.status==='fulfilled'&&x.value===true).length,1);
  assert.equal(result.filter(x=>x.status==='rejected').length,1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE deleted=1').get()!.n,2);
  const attached=sql.prepare('SELECT a.state,a.purge_after,p.trashed_at FROM attachments a JOIN posts p ON p.id=a.post_id').get()!;
  assert.equal(attached.state,'active');assert.equal(Number(attached.purge_after)-Number(attached.trashed_at),604800);
  assert.equal(sql.prepare('SELECT used_bytes FROM storage_quota').get()!.used_bytes,4);
  const restore=await previewBulk(db,[1,2],'restore',ts());assert.ok(restore);
  assert.equal(await executeBulk(db,1,'restore',restore.snapshot,ts(),key(5)),true);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE deleted=0 AND pinned=0').get()!.n,3);
  assert.equal(sql.prepare('SELECT purge_after FROM attachments').get()!.purge_after,null);
  assert.equal(sql.prepare('SELECT body FROM posts WHERE id=1').get()!.body,'first body');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1 AND deleted=0').get()!.n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'post.bulk_%'").get()!.n,8);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,4);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM point_ledger').get()!.n,0);
  await pruneBulk(db,ts()+BULK_RETENTION+1);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,0);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM audit_log').get()!.n,8);
 }finally{sql.close();}
});
test('stale same-second edit, invalid state, inactive actor, expiry and invalid DB input reject entire batch',async()=>{
 const {sql,db}=fixture();try{
  const plan=await previewBulk(db,[1,2],'trash',ts());assert.ok(plan);
  sql.exec("UPDATE posts SET title='updated in the same second' WHERE id=2");
  assert.equal(sql.prepare('SELECT updated_at FROM posts WHERE id=2').get()!.updated_at,plan.snapshot[1][5]);
  await assert.rejects(executeBulk(db,1,'trash',plan.snapshot,ts(),key(1)),/bulk_stale/);
  assert.equal(sql.prepare('SELECT SUM(deleted) n FROM posts').get()!.n,0);
  const fresh=await previewBulk(db,[1,2],'trash',ts());assert.ok(fresh);
  for(const actor of [2,3,999])await assert.rejects(executeBulk(db,actor,'trash',fresh.snapshot,ts(),key(2)),/bulk_unavailable/);
  await assert.rejects(executeBulk(db,1,'trash',fresh.snapshot,ts()-601,key(3)),/bulk_unavailable/);
  const insert=sql.prepare('INSERT INTO post_bulk_jobs(request_id,actor_id,action,snapshot,issued_at) VALUES(?,1,?,?,?)');
  for(const raw of ['null','[]','[1]','not-json',JSON.stringify([fresh.snapshot[0],fresh.snapshot[0]]),JSON.stringify(Array.from({length:51},(_,i)=>[i+1,...fresh.snapshot[0].slice(1)]))])assert.throws(()=>insert.run(key(4),'trash',raw,ts()),/bulk_snapshot|malformed JSON/);
  sql.exec("UPDATE post_bulk_quota SET job_count=4096");
  await assert.rejects(executeBulk(db,1,'trash',fresh.snapshot,ts(),key(5)),/bulk_unavailable/);
  sql.exec("UPDATE post_bulk_quota SET job_count=0");
  assert.equal(await executeBulk(db,1,'trash',fresh.snapshot,ts(),key(6)),true);
  const restore=await previewBulk(db,[1,2],'restore',ts());assert.ok(restore);
  sql.exec('UPDATE posts SET trashed_at=unixepoch()-604800 WHERE id=2');
  await assert.rejects(executeBulk(db,1,'restore',restore.snapshot,ts(),key(7)),/bulk_stale/);
  assert.equal(sql.prepare('SELECT SUM(deleted) n FROM posts').get()!.n,2);
  assert.equal(await previewBulk(db,[1,2],'restore',ts()),null);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM audit_log').get()!.n,2);
 }finally{sql.close();}
});
test('bulk move binds destination and moves all selected posts atomically with files and comments',async()=>{
 const {sql,db}=fixture();try{
  sql.exec("INSERT INTO boards(id,slug,group_id,name,list_level,read_level,download_level,secret_mode,upload_count,upload_bytes) SELECT 99,'move-target',group_id,'Target',list_level,read_level,download_level,1,upload_count,upload_bytes FROM boards WHERE id=2");
  const review=await previewBulk(db,[1,2,3],'move',ts());assert.ok(review);
  assert.equal(review.candidateCount,3);
  const candidates=await bulkDestinations(db,[1,2,3],review.candidateCount);
  assert.ok(candidates.some(b=>b.id===99));
  assert.deepEqual(await bulkDestinations(db,[1,2,3],50),candidates);
  const session=key(91),request=key(80),issued=ts(),mac=await signBulkReview(session,1,'move',review.snapshot,issued,request,99);
  assert.ok(mac);assert.equal(await validBulkReview(session,1,'move',review.snapshot,issued,request,mac,ts(),99),true);
  assert.equal(await validBulkReview(session,1,'move',review.snapshot,issued,request,mac,ts(),98),false);
  sql.exec("UPDATE boards SET upload_count=0 WHERE id=99");
  const blocked=await bulkDestinations(db,[1,2,3]);
  assert.ok(!blocked.some(b=>b.id===99));
  assert.deepEqual(await bulkDestinations(db,[1,2,3],50),blocked);
  await assert.rejects(executeBulk(db,1,'move',review.snapshot,issued,request,99),/post_move_files/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=2').get()!.n,3);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,0);
  sql.exec("UPDATE boards SET upload_count=(SELECT upload_count FROM boards WHERE id=2) WHERE id=99");
  assert.equal(await executeBulk(db,1,'move',review.snapshot,issued,request,99),true);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=99').get()!.n,3);
  assert.equal(sql.prepare('SELECT secret FROM posts WHERE id=3').get()!.secret,1);
  assert.equal(sql.prepare('SELECT body FROM posts WHERE id=1').get()!.body,'first body');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1').get()!.n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM attachments WHERE post_id=1 AND state='active'").get()!.n,1);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='post.bulk_move'").get()!.n,3);
  await assert.rejects(executeBulk(db,1,'move',review.snapshot,issued,request,99),/bulk_unavailable/);
 }finally{sql.close()}
});
test('full-page migration keeps existing move jobs and supports 50 atomic moves, deletes and restores',async()=>{
 const {sql,db}=fixture('0061_bulk_post_move.sql');
 try{
  sql.exec("INSERT INTO boards(id,slug,group_id,name,list_level,read_level,download_level,secret_mode,upload_count,upload_bytes) SELECT 99,'move-target',group_id,'Target',list_level,read_level,download_level,1,upload_count,upload_bytes FROM boards WHERE id=2; WITH RECURSIVE n(i) AS (SELECT 4 UNION ALL SELECT i+1 FROM n WHERE i<51) INSERT INTO posts(id,board_id,author_id,title,body) SELECT i,2,2,'QA page '||i,'body' FROM n");
  const old=await previewBulk(db,[51],'move',ts());assert.ok(old);
  assert.equal(await executeBulk(db,1,'move',old.snapshot,ts(),key(1),99),true);
  const saved=sql.prepare('SELECT * FROM post_bulk_jobs').all(),audit=sql.prepare('SELECT * FROM audit_log').all();
  sql.exec(readFileSync(new URL('../migrations/0062_bulk_full_page.sql',import.meta.url),'utf8'));
  assert.deepEqual(sql.prepare('SELECT * FROM post_bulk_jobs').all(),saved);
  assert.deepEqual(sql.prepare('SELECT * FROM audit_log').all(),audit);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,1);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  const ids=Array.from({length:50},(_,i)=>i+1),plan=await previewBulk(db,ids,'move',ts());assert.ok(plan);
  assert.equal(plan.snapshot.length,50);assert.ok((await bulkDestinations(db,ids)).some(b=>b.id===99));
  assert.equal(await previewBulk(db,[...ids,51],'move',ts()),null);
  sql.exec("UPDATE posts SET title='stale last row' WHERE id=50");
  await assert.rejects(executeBulk(db,1,'move',plan.snapshot,ts(),key(2),99),/bulk_stale/);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=2').get()!.n,50);
  const fresh=await previewBulk(db,ids,'move',ts());assert.ok(fresh);
  assert.equal(await executeBulk(db,1,'move',fresh.snapshot,ts(),key(3),99),true);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts WHERE board_id=99').get()!.n,51);
  const trash=await previewBulk(db,ids,'trash',ts());assert.ok(trash);
  assert.equal(await executeBulk(db,1,'trash',trash.snapshot,ts(),key(4)),true);
  assert.equal(sql.prepare('SELECT SUM(deleted) n FROM posts').get()!.n,50);
  const restore=await previewBulk(db,ids,'restore',ts());assert.ok(restore);
  assert.equal(await executeBulk(db,1,'restore',restore.snapshot,ts(),key(5)),true);
  assert.equal(sql.prepare('SELECT SUM(deleted) n FROM posts').get()!.n,0);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM attachments WHERE post_id=1 AND state=\'active\'').get()!.n,1);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1').get()!.n,1);
  assert.equal(sql.prepare('SELECT job_count FROM post_bulk_quota').get()!.job_count,4);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM post_bulk_jobs').get()!.n,4);
 }finally{sql.close()}
});
test('permission comparison uses board visibility, member requirement, independent levels and disabled features',()=>{
 const b:PermissionBoard={id:2,name:'QA',enabled:1,list_level:0,read_level:2,write_level:3,comment_level:2,download_level:4,upload_level:5,upload_count:10,comments_enabled:1,secret_mode:1,read_cost:3,download_cost:4};
 assert.deepEqual(boardPermissions(b,0),{list:true,read:false,write:false,comment:false,download:false,upload:false});
 assert.deepEqual(boardPermissions(b,2),{list:true,read:true,write:false,comment:true,download:false,upload:false});
 assert.deepEqual(boardPermissions(b,4),{list:true,read:true,write:true,comment:true,download:true,upload:false});
 assert.deepEqual(boardPermissions(b,5),{list:true,read:true,write:true,comment:true,download:true,upload:true});
 assert.deepEqual(boardPermissions({...b,enabled:0},9),{list:false,read:false,write:false,comment:false,download:false,upload:false});
 assert.deepEqual(boardPermissions({...b,enabled:0,comments_enabled:0,upload_count:0},10),{list:true,read:true,write:true,comment:false,download:true,upload:false});
 assert.equal(permissionLevel('10'),10);assert.equal(permissionLevel('0'),0);assert.equal(permissionLevel('11'),2);assert.equal(permissionLevel('1e0'),2);
});
