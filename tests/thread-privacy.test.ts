import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {commentVisible,commentSecret} from '../src/comment-privacy.ts';
import {replyRootSql,replyChildrenSql} from './fixtures/legacy-post-replies.ts';
import {latestCommentsSql} from '../src/activity-extras.ts';
import {reportTargetSql,targetArgs} from '../src/moderation.ts';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2),(2,'writer','writer@example.invalid','Writer','fixture','member',2),(3,'other','other@example.invalid','Other','fixture','member',2),(4,'admin','admin@example.invalid','Admin','fixture','admin',10);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'Root','root body'),(2,2,1,'Other','other body')");
 return db;
}
test('private comments restrict participants, replies, direct reports and public recent feed',()=>{
 const db=fixture();
 try{
  const insert=db.prepare('INSERT INTO comments(post_id,author_id,body,parent_id,secret) VALUES(?,?,?,?,?) RETURNING id');
  const privateId=Number(insert.get(1,2,'Private comment',null,1)!.id);
  const visible=(uid:number,admin=0)=>db.prepare('WITH actor AS (SELECT ? uid,? admin) SELECT c.id FROM comments c JOIN posts p ON p.id=c.post_id CROSS JOIN actor WHERE c.deleted=0 AND '+commentVisible()+' ORDER BY c.id').all(uid,admin).map(x=>x.id);
  assert.deepEqual(visible(0),[]);assert.deepEqual(visible(3),[]);
  for(const [id,admin] of [[1,0],[2,0],[4,1]])assert.deepEqual(visible(id,admin),[privateId]);
  assert.throws(()=>insert.get(1,3,'Guessed',privateId,1),/comment_parent/);
  assert.throws(()=>insert.get(1,1,'Public leak',privateId,0),/comment_parent/);
  const reply=Number(insert.get(1,1,'Private reply',privateId,1)!.id);
  const third=Number(insert.get(1,2,'Private nested',reply,1)!.id);
  assert.deepEqual(visible(1),[privateId,reply,third]);assert.deepEqual(visible(2),[privateId,reply,third]);assert.deepEqual(visible(3),[]);
  assert.throws(()=>insert.get(2,2,'Cross post',privateId,1),/comment_parent/);
  assert.throws(()=>db.prepare('UPDATE comments SET secret=0 WHERE id=?').run(privateId),/comment_secret_immutable/);
  assert.equal(db.prepare(reportTargetSql).get(...targetArgs({uid:3,post:1,slug:'free',comment:privateId})),undefined);
  assert.ok(db.prepare(reportTargetSql).get(...targetArgs({uid:1,post:1,slug:'free',comment:privateId})));
  const pub=Number(insert.get(1,3,'Public comment',null,0)!.id);
  assert.deepEqual(db.prepare(latestCommentsSql).all(99999,0,0).map(x=>x.id),[pub]);
  assert.deepEqual(visible(3),[pub]);
  const secretReply=Number(insert.get(1,2,'Private to other',pub,1)!.id);
  assert.ok(visible(3).includes(secretReply));assert.ok(!visible(0).includes(secretReply));
  assert.equal(commentSecret('2'),null);assert.equal(commentSecret(''),0);
 }finally{db.close()}
});
test('nested post and comment chains accept ten levels and reject deeper or mismatched ancestors',()=>{
 const db=fixture();
 try{
  db.exec('UPDATE boards SET reply_enabled=1 WHERE id=2');
  let post=1;
  const add=db.prepare("INSERT INTO posts(board_id,author_id,title,body,parent_post_id) VALUES(2,2,'Reply','body',?) RETURNING id");
  for(let depth=2;depth<=10;depth++){
   assert.ok(db.prepare(replyRootSql).get(post,2,2,2,0,2));const parent=post;post=Number(add.get(parent)!.id);
   assert.ok(db.prepare(replyChildrenSql).all(2,parent,2,2,0,2).some(x=>x.id===post));
  }
  assert.equal(db.prepare(replyRootSql).get(post,2,2,2,0,2),undefined);
  assert.throws(()=>add.get(post),/post_reply_denied/);
  let comment=Number(db.prepare("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'Root comment') RETURNING id").get()!.id);
  const reply=db.prepare("INSERT INTO comments(post_id,author_id,body,parent_id) VALUES(1,2,'Nested comment',?) RETURNING id");
  for(let depth=2;depth<=10;depth++)comment=Number(reply.get(comment)!.id);
  assert.throws(()=>reply.get(comment),/comment_parent/);
  db.prepare('UPDATE comments SET deleted=1 WHERE id=?').run(comment);
  assert.throws(()=>reply.get(comment),/comment_parent/);
 }finally{db.close()}
});
test('independent ordinary post privacy can change without exposing old private contributions or modifying reply chains',()=>{
 const db=fixture();
 try{
  const toggle=db.prepare('UPDATE posts SET secret=? WHERE id=?');
  toggle.run(1,1);toggle.run(0,1);
  db.exec("INSERT INTO comments(post_id,author_id,body,secret) VALUES(1,2,'Previously private discussion',0),(1,1,'Owner comment',0),(1,3,'Explicit private comment',1)");
  toggle.run(1,1);
  db.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,4,'Private contribution')");
  toggle.run(0,1);
  assert.equal(db.prepare('SELECT secret FROM posts WHERE id=1').get()!.secret,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1 AND secret=1').get()!.n,4);
  assert.deepEqual(db.prepare(latestCommentsSql).all(99999,0,0),[]);
  const visible=(uid:number,admin=0)=>db.prepare('WITH actor AS (SELECT ? uid,? admin) SELECT c.body FROM comments c JOIN posts p ON p.id=c.post_id CROSS JOIN actor WHERE c.post_id=1 AND c.deleted=0 AND '+commentVisible()).all(uid,admin).map(x=>x.body);
  assert.deepEqual(visible(0),[]);assert.deepEqual(visible(2),['Previously private discussion']);assert.equal(visible(1).length,4);
  assert.throws(()=>db.exec("UPDATE comments SET secret=0 WHERE post_id=1"),/comment_secret_immutable/);
  db.exec("INSERT INTO comments(post_id,author_id,body) VALUES(1,2,'New public comment')");
  assert.equal(db.prepare(latestCommentsSql).all(99999,0,0).length,1);
  assert.throws(()=>db.exec("UPDATE comments SET secret=1 WHERE post_id=1 AND secret=0"),/comment_secret_immutable/);
  db.exec('UPDATE boards SET reply_enabled=1 WHERE id=2');
  const child=Number(db.prepare("INSERT INTO posts(board_id,author_id,title,body,parent_post_id) VALUES(2,2,'Reply','body',2) RETURNING id").get()!.id);
  assert.throws(()=>toggle.run(1,child),/post_secret_immutable/);
  assert.throws(()=>toggle.run(1,2),/post_secret_immutable/);
  toggle.run(1,1);
  db.exec('UPDATE boards SET secret_mode=2 WHERE id=2');
  assert.throws(()=>toggle.run(0,1),/post_secret_immutable/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1 AND secret=0').get()!.n,1,'failed change must roll back comment privacy');
  db.exec('UPDATE boards SET secret_mode=0 WHERE id=2');
  toggle.run(0,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM comments WHERE post_id=1 AND secret=0').get()!.n,0);
  assert.throws(()=>toggle.run(1,1),/post_secret_immutable/);
 }finally{db.close()}
});
