import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {signedPoints,TRASH_SECONDS,writeFailure} from '../src/operations.ts';
function db(){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql','0005_points_moderation.sql','0006_communications.sql','0007_identity.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa1','qa1@example.invalid','QA1','fixture','member',2),(2,'qa2','qa2@example.invalid','QA2','fixture','member',2),(3,'qa3','qa3@example.invalid','QA3','fixture','admin',10)");
 return sql;
}
const balance=(sql:DatabaseSync,id=1)=>sql.prepare('SELECT point_balance FROM users WHERE id=?').get(id)!.point_balance;
test('signed point settings and error mapping',()=>{
 assert.equal(signedPoints('-1000'),-1000);assert.equal(signedPoints('1001',-1000,1000,7),7);
 assert.equal(signedPoints('1.5'),0);assert.equal(signedPoints('1e2'),0);assert.ok(writeFailure(Error('point_insufficient')));assert.equal(writeFailure(Error('other')),null);
});
test('points disabled by default, signup and post/comment award once',()=>{
 const sql=db();
 sql.exec("UPDATE boards SET write_points=10,comment_points=3 WHERE id=2; INSERT INTO posts(board_id,author_id,title,body) VALUES(2,1,'disabled','body')");
 assert.equal(balance(sql),0);
 sql.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE settings SET value='100' WHERE key='signup_points';INSERT INTO users(id,username,email,display_name,password_hash) VALUES(4,'qa4','qa4@example.invalid','QA4','fixture');INSERT INTO posts(board_id,author_id,title,body) VALUES(2,1,'post','body');INSERT INTO comments(post_id,author_id,body) VALUES(2,1,'comment');INSERT INTO posts(board_id,author_id,title,body) VALUES(2,3,'admin','body')");
 assert.equal(balance(sql),13);assert.equal(balance(sql,4),100);assert.equal(balance(sql,3),0);
 sql.exec("UPDATE posts SET title='edited' WHERE id=2;UPDATE comments SET body='edited' WHERE id=1;UPDATE posts SET deleted=1 WHERE id=2;UPDATE posts SET deleted=0 WHERE id=2");
 assert.equal(balance(sql),13);assert.equal(sql.prepare('SELECT COUNT(*) n FROM point_ledger').get()!.n,3);
 sql.close();
});
test('signed charge rejects insufficient funds atomically; balance and count stay consistent',()=>{
 const sql=db();
 sql.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET write_points=-5,comment_points=-3 WHERE id=2");
 assert.throws(()=>sql.exec("INSERT INTO posts(board_id,author_id,title,body) VALUES(2,1,'unaffordable','body')"),/point_insufficient/);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM posts').get()!.n,0);
 sql.exec("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after,actor_id) VALUES(1,'adjust:one','adjustment',6,'test',6,3);INSERT INTO posts(board_id,author_id,title,body) VALUES(2,1,'paid','body')");
 assert.equal(balance(sql),1);
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,1,'unaffordable')"),/point_insufficient/);
 assert.equal(sql.prepare('SELECT comment_count FROM posts WHERE id=1').get()!.comment_count,0);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM comments').get()!.n,0);
 assert.throws(()=>sql.exec("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after,actor_id) VALUES(1,'adjust:one','adjustment',6,'duplicate',7,3)"),/UNIQUE/);
 assert.equal(balance(sql),1);
 assert.throws(()=>sql.exec("UPDATE point_ledger SET delta=2"),/point_immutable/);
 assert.throws(()=>sql.exec("DELETE FROM point_ledger"),/point_immutable/);
 assert.throws(()=>sql.exec("INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after) VALUES(1,'bad','adjustment',1,'wrong balance',4)"),/point_balance_mismatch/);
 assert.equal(sql.prepare('SELECT SUM(delta) s FROM point_ledger WHERE user_id=1').get()!.s,balance(sql));
 sql.close();
});
test('reply must refer to active top-level comment in same accessible thread',()=>{
 const sql=db();sql.exec("INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'a','a'),(2,2,1,'b','b');INSERT INTO comments(id,post_id,author_id,body) VALUES(1,1,1,'parent')");
 sql.exec("INSERT INTO comments(id,post_id,author_id,body,parent_id) VALUES(2,1,2,'reply',1)");
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(2,2,'cross',1)"),/comment_parent/);
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(1,2,'nested',2)"),/comment_parent/);
 sql.exec('UPDATE comments SET deleted=1 WHERE id=1');
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(1,2,'removed',1)"),/comment_parent/);
 assert.equal(sql.prepare('SELECT comment_count FROM posts WHERE id=1').get()!.comment_count,1);
 assert.throws(()=>sql.exec('UPDATE comments SET parent_id=NULL WHERE id=2'),/comment_identity/);
 sql.exec('UPDATE boards SET comments_enabled=0 WHERE id=2');
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'disabled')"),/comment_forbidden/);
 sql.close();
});
test('moving post preserves files and IDs and disallows wider permissions',()=>{
 const sql=db();
 sql.exec("INSERT INTO boards(id,slug,group_id,name,read_level) VALUES(3,'restrict',1,'Restricted',3);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'post','body');INSERT INTO comments(post_id,author_id,body) VALUES(1,1,'reply');INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'key','file',4)");
 assert.throws(()=>sql.exec('UPDATE posts SET board_id=3 WHERE id=1'),/post_move_pending/);
 sql.exec("UPDATE attachments SET state='active';UPDATE posts SET board_id=3 WHERE id=1");
 assert.equal(sql.prepare('SELECT board_id FROM posts WHERE id=1').get()!.board_id,3);
 assert.equal(sql.prepare('SELECT post_id FROM comments').get()!.post_id,1);
 assert.equal(sql.prepare('SELECT object_key FROM attachments').get()!.object_key,'key');
 assert.throws(()=>sql.exec('UPDATE posts SET board_id=2 WHERE id=1'),/post_move_policy/);
 sql.close();
});
test('trash retains reserved active files, restore clears expiration, expired or legacy restore denied',()=>{
 const sql=db();
 sql.exec("INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'a','a');INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'key','file',4);UPDATE attachments SET state='active';UPDATE posts SET deleted=1 WHERE id=1");
 const row=sql.prepare('SELECT a.state,a.purge_after,p.trashed_at FROM attachments a JOIN posts p ON p.id=a.post_id').get()!;
 assert.equal(row.state,'active');assert.equal(Number(row.purge_after)-Number(row.trashed_at),TRASH_SECONDS);
 assert.equal(sql.prepare('SELECT used_bytes FROM storage_quota').get()!.used_bytes,4);
 sql.exec('UPDATE posts SET deleted=0 WHERE id=1');
 assert.equal(sql.prepare('SELECT purge_after FROM attachments').get()!.purge_after,null);
 sql.exec('UPDATE posts SET deleted=1 WHERE id=1;UPDATE posts SET trashed_at=unixepoch()-604800 WHERE id=1');
 assert.throws(()=>sql.exec('UPDATE posts SET deleted=0 WHERE id=1'),/trash_expired/);
 sql.exec('UPDATE posts SET trashed_at=NULL WHERE id=1');
 assert.throws(()=>sql.exec('UPDATE posts SET deleted=0 WHERE id=1'),/trash_expired/);
 sql.close();
});
