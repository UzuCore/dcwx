import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {mailBox,mailCondition,maintainCommunications,messageFailure} from '../src/communications.ts';
function db(){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql','0005_points_moderation.sql','0006_communications.sql','0007_identity.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa1','qa1@example.invalid','QA1','fixture','member',2),(2,'qa2','qa2@example.invalid','QA2','fixture','member',2),(3,'qa3','qa3@example.invalid','QA3','fixture','admin',10),(4,'qa4','qa4@example.invalid','QA4','fixture','member',2)");
 return sql;
}
function send(sql:DatabaseSync,sender:number,recipient:number,key:string){
 return sql.prepare("INSERT INTO messages(sender_id,recipient_id,request_key,subject,body) VALUES(?,?,?,?,?)").run(sender,recipient,key,'subject','body');
}
test('mailbox direction is allowlisted and unavailable failures do not reveal recipient state',()=>{
 assert.equal(mailBox('sent'),'sent');assert.equal(mailBox('invalid'),'inbox');
 assert.equal(mailCondition('inbox'),'recipient_id=? AND recipient_deleted=0');
 assert.equal(mailCondition('sent'),'sender_id=? AND sender_deleted=0');
 assert.ok(messageFailure('message_unavailable'));assert.equal(messageFailure('other'),null);
});
test('message identity, opt-out, blocks, active users and global switch',()=>{
 const sql=db();send(sql,1,2,'a');
 assert.throws(()=>send(sql,1,2,'a'),/UNIQUE/);
 assert.throws(()=>send(sql,1,1,'b'),/message_unavailable/);
 sql.exec('UPDATE users SET receive_messages=0 WHERE id=2');
 assert.throws(()=>send(sql,1,2,'c'),/message_unavailable/);
 sql.exec('UPDATE users SET receive_messages=1 WHERE id=2;INSERT INTO message_blocks(user_id,blocked_user_id) VALUES(2,1)');
 assert.throws(()=>send(sql,1,2,'d'),/message_unavailable/);
 assert.throws(()=>send(sql,2,1,'e'),/message_unavailable/);
 sql.exec('DELETE FROM message_blocks;UPDATE users SET active=0 WHERE id=1');
 assert.throws(()=>send(sql,1,2,'f'),/message_unavailable/);
 assert.throws(()=>send(sql,2,1,'g'),/message_unavailable/);
 sql.exec("UPDATE users SET active=1 WHERE id=1;UPDATE settings SET value='0' WHERE key='messages_enabled'");
 assert.throws(()=>send(sql,1,2,'h'),/message_unavailable/);
 assert.throws(()=>sql.exec("UPDATE messages SET body='changed'"),/message_identity/);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM messages').get()!.n,1);sql.close();
});
test('independent mailbox deletion and fixed retention',()=>{
 const sql=db();send(sql,1,2,'a');
 const row=sql.prepare('SELECT expires_at-created_at AS ttl FROM messages').get()!;
 assert.equal(row.ttl,90*86400);
 sql.exec('UPDATE messages SET sender_deleted=1 WHERE id=1');
 assert.equal(sql.prepare('SELECT recipient_deleted FROM messages WHERE id=1').get()!.recipient_deleted,0);
 sql.exec('UPDATE messages SET read_at=unixepoch() WHERE id=1;UPDATE messages SET recipient_deleted=1 WHERE id=1');
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM messages').get()!.n,0);
 sql.close();
});
test('mailbox cap is enforced in both directions and releases on independent deletion',()=>{
 const sql=db();
 for(let i=0;i<500;i++)send(sql,1,2,'m'+i);
 assert.throws(()=>send(sql,1,3,'sentfull'),/message_unavailable/);
 assert.throws(()=>send(sql,3,2,'inboxfull'),/message_unavailable/);
 sql.exec('UPDATE messages SET sender_deleted=1 WHERE id=1');
 send(sql,1,3,'sentnew');
 assert.throws(()=>send(sql,3,2,'stillfull'),/message_unavailable/);
 sql.exec('UPDATE messages SET recipient_deleted=1 WHERE id=1');
 send(sql,3,2,'inboxnew');
 assert.ok(sql.prepare('EXPLAIN QUERY PLAN SELECT id FROM messages WHERE recipient_id=2 AND recipient_deleted=0 AND id<300 ORDER BY id DESC LIMIT 31').all().some(x=>String(x.detail).includes('messages_inbox_idx')));
 sql.close();
});
test('notifications are deduplicated, scoped to recipients, honor preferences and privacy',()=>{
 const sql=db();
 sql.exec("INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'post','body');INSERT INTO comments(id,post_id,author_id,body) VALUES(1,1,2,'parent');INSERT INTO comments(id,post_id,author_id,body,parent_id) VALUES(2,1,3,'reply',1);");
 assert.deepEqual(sql.prepare('SELECT user_id,comment_id,kind FROM notifications ORDER BY comment_id,user_id').all().map(x=>[x.user_id,x.comment_id,x.kind]),[[1,1,'comment'],[1,2,'comment'],[2,2,'reply']]);
 sql.exec("INSERT INTO comments(id,post_id,author_id,body) VALUES(3,1,1,'own');INSERT INTO comments(id,post_id,author_id,body,parent_id) VALUES(4,1,2,'reply author',3)");
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM notifications WHERE comment_id=4 AND user_id=1 AND kind=\'reply\'').get()!.n,1);
 sql.exec("UPDATE users SET receive_notifications=0 WHERE id=1;INSERT INTO comments(id,post_id,author_id,body) VALUES(5,1,2,'no notify')");
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM notifications WHERE comment_id=5').get()!.n,0);
 sql.exec("UPDATE users SET receive_notifications=1 WHERE id=1;INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(2,2,1,'secret','private',1);INSERT INTO comments(id,post_id,author_id,body) VALUES(6,2,3,'admin comment')");
 assert.deepEqual(sql.prepare('SELECT user_id FROM notifications WHERE comment_id=6').all().map(x=>x.user_id),[1]);
 sql.exec("UPDATE boards SET read_level=3 WHERE id=2;INSERT INTO comments(id,post_id,author_id,body) VALUES(7,1,3,'restricted')");
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM notifications WHERE comment_id=7').get()!.n,0);
 sql.exec("UPDATE settings SET value='0' WHERE key='notifications_enabled';UPDATE boards SET read_level=0 WHERE id=2;INSERT INTO posts(id,board_id,author_id,title,body) VALUES(3,2,3,'admin','body');INSERT INTO comments(id,post_id,author_id,body) VALUES(8,3,2,'global disabled')");
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM notifications WHERE comment_id=8').get()!.n,0);
 sql.close();
});
test('notifications cap and expiry are bounded; point debit failure rolls notification back',async()=>{
 const sql=db();
 sql.exec("INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'post','body')");
 for(let i=0;i<205;i++)sql.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'new')");
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=1').get()!.n,200);
 assert.equal(sql.prepare('SELECT MIN(comment_id) n FROM notifications WHERE user_id=1').get()!.n,6);
 sql.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET comment_points=-1 WHERE id=2");
 assert.throws(()=>sql.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'fail')"),/point_insufficient/);
 assert.equal(sql.prepare('SELECT MAX(comment_id) n FROM notifications').get()!.n,205);
 send(sql,1,2,'mail');
 const adapter={prepare(q:string){return{bind(...args:any[]){return{run(){const x=sql.prepare(q).run(...args);return{meta:{changes:Number(x.changes)}};}};}};},async batch(stmts:any[]){return stmts.map(s=>s.run());}};
 const ts=Number(sql.prepare('SELECT MAX(expires_at) n FROM notifications').get()!.n);
 assert.deepEqual(await maintainCommunications(adapter as any,ts),{messages:0,notifications:200});
 const expiry=Number(sql.prepare('SELECT expires_at FROM messages').get()!.expires_at);
 assert.deepEqual(await maintainCommunications(adapter as any,expiry),{messages:1,notifications:0});
 sql.close();
});
test('admin text copy is non-privilege-expanding, immutable provenance and no points or dependent copies',()=>{
 const sql=db();
 sql.exec("INSERT INTO boards(id,slug,group_id,name,read_level) VALUES(3,'restricted',1,'Restricted',3);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'post','body');INSERT INTO comments(post_id,author_id,body) VALUES(1,1,'comment');INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'key','file',4);UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET write_points=10 WHERE id=3");
 const copy=(target:number,actor:number,source:number,key:string)=>sql.prepare("INSERT INTO posts(board_id,author_id,title,body,copied_from,copy_request) SELECT ?,?,title,body,id,? FROM posts WHERE id=?").run(target,actor,key,source);
 copy(3,3,1,'copy1');
 assert.equal(sql.prepare('SELECT copied_from FROM posts WHERE id=2').get()!.copied_from,1);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='post.copy' AND target='1->2' AND actor_id=3").get()!.n,1);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=2').get()!.n,0);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM attachments WHERE post_id=2').get()!.n,0);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM point_ledger').get()!.n,0);
 assert.throws(()=>copy(3,3,1,'copy1'),/UNIQUE/);
 assert.throws(()=>copy(2,3,2,'wider'),/post_copy_policy/);
 assert.throws(()=>copy(2,1,1,'member'),/post_copy_policy/);
 sql.exec("INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(5,2,1,'secret','body',1)");
 assert.throws(()=>copy(2,3,5,'private'),/post_copy_policy/);
 assert.throws(()=>sql.exec('UPDATE posts SET copied_from=NULL WHERE id=2'),/post_copy_identity/);
 sql.close();
});
