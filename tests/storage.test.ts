import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {safeFileName,disposition,utcKeys,reserveOperation,reserveAttachment,activateAttachment,putAttachmentStream,deleteAttachment,maintainStorage,quota,OP_LIMITS} from '../src/storage.ts';
function database(){
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash) VALUES (1,'test','test@example.invalid','Test','fixture'); INSERT INTO posts(id,board_id,author_id,title,body) VALUES (1,2,1,'test','test');");
 const db={
  prepare(query:string){return {bind(...args:any[]){return statement(query,args);},...statement(query,[])};},
  async batch(stmts:any[]){sql.exec('BEGIN');try{const rows=[];for(const st of stmts)rows.push(await st.execute());sql.exec('COMMIT');return rows;}catch(e){sql.exec('ROLLBACK');throw e;}}
 };
 function statement(q:string,args:any[]){return {async first(){return sql.prepare(q).get(...args)??null;},async run(){const r=sql.prepare(q).run(...args);return {meta:{changes:Number(r.changes)}};},async all(){return {results:sql.prepare(q).all(...args)};},async execute(){return /^SELECT\b/i.test(q)?this.all():this.run()}};}
 return {sql,db:db as any};
}
test('filename sanitization and safe download header',()=>{
 assert.equal(safeFileName('../bad\\file\r\n.html'),'.._bad_file__.html');
 assert.equal(safeFileName('..'),'download');
 const v=disposition('한글 "파일"\r\n.svg');
 assert.ok(v.startsWith('attachment; filename="'));
 assert.ok(v.includes("filename*=UTF-8''"));
 assert.ok(!v.includes('\r')&&!v.includes('\n'));
 assert.doesNotThrow(()=>disposition('🙂'.repeat(161)));
 assert.equal(safeFileName('bad\ud800🙂\udfff.txt'),'bad_🙂_.txt');
 assert.doesNotThrow(()=>disposition('bad\ud800.txt'));
});
test('streaming upload preserves bytes and cancels the producer on storage failure',async()=>{
 const source=new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));c.close()}});
 const good={async put(_key:string,body:ReadableStream<Uint8Array>){const bytes=new Uint8Array(await new Response(body).arrayBuffer());assert.deepEqual([...bytes],[1,2,3]);return {size:bytes.length}}} as unknown as R2Bucket;
 assert.equal((await putAttachmentStream(good,'fixture',source,3,new TransformStream())).size,3);
 let canceled=false;
 const slow=new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(64))},cancel(){canceled=true}});
 const bad={async put(){throw Error('storage unavailable')}} as unknown as R2Bucket;
 await assert.rejects(putAttachmentStream(bad,'fixture',slow,1000000,new TransformStream()),/storage unavailable/);
 for(let i=0;i<20&&!canceled;i++)await new Promise(r=>setTimeout(r,5));
 assert.ok(canceled,'source promptly canceled after R2 failure');
});
test('concurrent maintenance retries release an attachment reservation exactly once',async()=>{
 const {db,sql}=database();
 try{
  const a=await reserveAttachment(db,1,1,'concurrent','retry.txt',20);
  assert.ok(a);
  const ts=Math.floor(Date.now()/1000);
  sql.prepare("UPDATE attachments SET updated_at=? WHERE id=?").run(ts-86401,a.id);
  let entered!:()=>void,release!:()=>void;
  const started=new Promise<void>(r=>entered=r),resume=new Promise<void>(r=>release=r);
  const first=maintainStorage(db,{delete:async(keys:string[])=>{assert.deepEqual(keys,['concurrent']);entered();await resume}} as unknown as R2Bucket,ts);
  await started;
  try{
   assert.equal((await quota(db))?.used_bytes,20);
   assert.equal(await maintainStorage(db,{delete:async(keys:string[])=>assert.deepEqual(keys,['concurrent'])} as unknown as R2Bucket,ts+1),1);
   assert.equal((await quota(db))?.used_bytes,0);
  }finally{release();await first}
  assert.equal((await quota(db))?.used_bytes,0);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM attachments').get()!.n,0);
 }finally{sql.close()}
});
test('UTC usage windows',()=>assert.deepEqual(utcKeys(new Date('2026-12-31T23:59:59Z')),{day:'2026-12-31',month:'2026-12'}));
test('operation reservation enforces day, month, rollover and late-request safety',async()=>{
 const {db,sql}=database();
 const d=new Date('2026-12-11T01:00:00Z');
 assert.equal(await reserveOperation(db,'B',d),true);
 sql.prepare("UPDATE storage_operations SET day_count=? WHERE kind='B'").run(OP_LIMITS.B.day-1);
 assert.equal(await reserveOperation(db,'B',d),true);
 assert.equal(await reserveOperation(db,'B',d),false);
 assert.equal(sql.prepare("SELECT day_count FROM storage_operations WHERE kind='B'").get()!.day_count,OP_LIMITS.B.day);
 assert.equal(await reserveOperation(db,'B',new Date('2026-12-12T00:00:00Z')),true);
 assert.equal(await reserveOperation(db,'B',d),false);
 sql.prepare("UPDATE storage_operations SET month_count=? WHERE kind='B'").run(OP_LIMITS.B.month);
 assert.equal(await reserveOperation(db,'B',new Date('2026-12-13T00:00:00Z')),false);
 assert.equal(await reserveOperation(db,'B',new Date('2027-01-01T00:00:00Z')),true);
 assert.equal(sql.prepare("SELECT month_count FROM storage_operations WHERE kind='B'").get()!.month_count,1);
 assert.equal(await reserveOperation(db,'A',d),true);
 sql.close();
});
test('storage reservation and immutable file identity',async()=>{
 const {db,sql}=database();
 sql.exec('UPDATE storage_quota SET max_bytes=30,warning_bytes=24');
 const a=await reserveAttachment(db,1,1,'a','a.txt',20);
 assert.ok(a);
 await assert.rejects(reserveAttachment(db,1,1,'b','b.txt',11),/attachment_storage_limit/);
 assert.equal((await quota(db))?.used_bytes,20);
 assert.throws(()=>sql.exec('UPDATE attachments SET bytes=1'),/attachment_immutable/);
 assert.ok(await activateAttachment(db,a!.id));
 sql.exec("UPDATE attachments SET state='deleting'");
 await assert.rejects(deleteAttachment(db,{delete:async()=>{throw Error('storage unavailable')}} as any,a!.id,'a'));
 assert.equal((await quota(db))?.used_bytes,20);
 await deleteAttachment(db,{delete:async()=>{}} as any,a!.id,'a');
 assert.equal((await quota(db))?.used_bytes,0);
 sql.close();
});
test('post attachment cap and upload activation after post removal',async()=>{
 const {db,sql}=database();
 for(let i=0;i<10;i++)assert.ok(await reserveAttachment(db,1,1,'f'+i,'f.txt',1));
 await assert.rejects(reserveAttachment(db,1,1,'eleven','f.txt',1),/attachment_count_limit/);
 assert.ok(await activateAttachment(db,1));
 sql.exec('UPDATE posts SET deleted=1 WHERE id=1');
 assert.equal(sql.prepare('SELECT state FROM attachments WHERE id=1').get()!.state,'active');
 assert.ok(sql.prepare('SELECT purge_after FROM attachments WHERE id=1').get()!.purge_after);
 assert.equal(await activateAttachment(db,2),false);
 await assert.rejects(reserveAttachment(db,1,1,'blocked','f.txt',1),/attachment_post_unavailable/);
 sql.close();
});
test('stale reservations: deletion failure retains capacity, retry releases once',async()=>{
 const {db,sql}=database();
 await reserveAttachment(db,1,1,'stale','s.txt',10);
 await reserveAttachment(db,1,1,'recent','r.txt',20);
 const ts=Math.floor(Date.now()/1000);
 sql.prepare("UPDATE attachments SET updated_at=? WHERE object_key='stale'").run(ts-86401);
 await assert.rejects(maintainStorage(db,{delete:async()=>{throw Error('temporary failure')}} as any,ts));
 assert.equal((await quota(db))?.used_bytes,30);
 assert.equal(sql.prepare("SELECT state FROM attachments WHERE object_key='stale'").get()!.state,'deleting');
 let keys:unknown;
 assert.equal(await maintainStorage(db,{delete:async(v:unknown)=>{keys=v;}} as any,ts),1);
 assert.deepEqual(keys,['stale']);
 assert.equal((await quota(db))?.used_bytes,20);
 assert.equal(await maintainStorage(db,{delete:async()=>{}} as any,ts),0);
 assert.equal((await quota(db))?.used_bytes,20);
 sql.close();
});
test('materialized comment count matches active rows',()=>{
 const {sql}=database();
 sql.exec("INSERT INTO comments(post_id,author_id,body) VALUES (1,1,'a'),(1,1,'b');");
 const count=()=>sql.prepare('SELECT comment_count FROM posts WHERE id=1').get()!.comment_count;
 assert.equal(count(),2);
 sql.exec('UPDATE comments SET deleted=1 WHERE id=1');assert.equal(count(),1);
 sql.exec('UPDATE comments SET deleted=0 WHERE id=1');assert.equal(count(),2);
 sql.exec('DELETE FROM comments WHERE id=1');assert.equal(count(),1);
 sql.close();
});
test('trash files are retained until expiry, then deleted and released',async()=>{
 const {db,sql}=database();
 const a=await reserveAttachment(db,1,1,'trash','trash.txt',4);assert.ok(a);assert.ok(await activateAttachment(db,a!.id));
 sql.exec('UPDATE posts SET deleted=1 WHERE id=1');
 const due=Number(sql.prepare('SELECT purge_after FROM attachments').get()!.purge_after);
 let deletes=0;const bucket={delete:async()=>{deletes++;}} as any;
 assert.equal(await maintainStorage(db,bucket,due-1),0);assert.equal(deletes,0);assert.equal((await quota(db))?.used_bytes,4);
 assert.equal(await maintainStorage(db,bucket,due),1);assert.equal(deletes,1);assert.equal((await quota(db))?.used_bytes,0);
 sql.close();
});
