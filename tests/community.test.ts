import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {boardOptions,defaultBoardOptions,newSecret,profileBio,visibleSecret} from '../src/community.ts';
function db(){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql','0005_points_moderation.sql','0006_communications.sql','0007_identity.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES (1,'qa1','qa1@example.invalid','QA1','fixture','member',2),(2,'qa2','qa2@example.invalid','QA2','fixture','member',2),(3,'qa3','qa3@example.invalid','QA3','fixture','admin',10); INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES (1,2,1,'public','public',0),(2,2,1,'private','private',1);");
 return sql;
}
test('board options default, preserve existing, validate bounds',()=>{
 const configured=boardOptions({secret_mode:'2',upload_count:'1',upload_bytes:'123',bad_enabled:'1'});
 assert.equal(configured.secret_mode,2);assert.equal(configured.upload_count,1);assert.equal(configured.upload_bytes,123);assert.equal(configured.bad_enabled,1);
 assert.deepEqual(boardOptions({upload_count:'11',upload_level:'0',secret_mode:'99'},configured),configured);
 assert.deepEqual(boardOptions({}),defaultBoardOptions);
});
test('secret selection and profile length',()=>{
 assert.equal(newSecret(0,'1'),0);assert.equal(newSecret(1,'1'),1);assert.equal(newSecret(2,'0'),1);
 assert.equal(visibleSecret(1,1,2,false),false);assert.equal(visibleSecret(1,1,1,false),true);assert.equal(visibleSecret(1,1,2,true),true);
 assert.equal(Array.from(profileBio('🙂'.repeat(600))).length,500);
});
test('existing public data preserved; private flags immutable and forced secret policy enforced',()=>{
 const sql=db();assert.equal(sql.prepare('SELECT secret FROM posts WHERE id=1').get()!.secret,0);
 assert.throws(()=>sql.exec('UPDATE posts SET secret=0 WHERE id=2'),/post_secret_immutable/);
 sql.exec('UPDATE boards SET secret_mode=2 WHERE id=2');
 assert.throws(()=>sql.exec("INSERT INTO posts(board_id,author_id,title,body) VALUES(2,1,'wrong','wrong')"),/post_secret_policy/);
 sql.exec("INSERT INTO posts(board_id,author_id,title,body,secret) VALUES(2,1,'valid','valid',1)");
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM posts WHERE secret=1').get()!.n,2);sql.close();
});
test('reaction uniqueness and atomic materialized counts',()=>{
 const sql=db();
 assert.throws(()=>sql.exec('INSERT INTO post_reactions(post_id,user_id,kind) VALUES(1,1,1)'),/reaction_forbidden/);
 assert.throws(()=>sql.exec('INSERT INTO post_reactions(post_id,user_id,kind) VALUES(2,2,1)'),/reaction_forbidden/);
 assert.throws(()=>sql.exec('INSERT INTO post_reactions(post_id,user_id,kind) VALUES(1,2,-1)'),/reaction_forbidden/);
 sql.exec('INSERT INTO post_reactions(post_id,user_id,kind) VALUES(1,2,1) ON CONFLICT DO NOTHING');
 sql.exec('INSERT INTO post_reactions(post_id,user_id,kind) VALUES(1,2,1) ON CONFLICT DO NOTHING');
 assert.equal(sql.prepare('SELECT good_count FROM posts WHERE id=1').get()!.good_count,1);
 sql.exec('UPDATE boards SET bad_enabled=1 WHERE id=2; INSERT INTO post_reactions(post_id,user_id,kind) VALUES(1,3,-1)');
 assert.equal(sql.prepare('SELECT bad_count FROM posts WHERE id=1').get()!.bad_count,1);
 assert.throws(()=>sql.exec('UPDATE post_reactions SET kind=-1 WHERE post_id=1 AND user_id=2'),/reaction_immutable/);
 sql.exec('DELETE FROM post_reactions WHERE post_id=1 AND user_id=2');
 assert.equal(sql.prepare('SELECT good_count FROM posts WHERE id=1').get()!.good_count,0);sql.close();
});
test('scrap privacy, deduplication and current board permissions',()=>{
 const sql=db();
 assert.throws(()=>sql.exec('INSERT INTO scraps(user_id,post_id) VALUES(2,2)'),/scrap_forbidden/);
 sql.exec('INSERT INTO scraps(user_id,post_id) VALUES(1,2); INSERT INTO scraps(user_id,post_id) VALUES(2,1) ON CONFLICT DO NOTHING; INSERT INTO scraps(user_id,post_id) VALUES(2,1) ON CONFLICT DO NOTHING');
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM scraps WHERE user_id=2').get()!.n,1);
 sql.exec('UPDATE boards SET read_level=4 WHERE id=2');
 assert.throws(()=>sql.exec('INSERT INTO scraps(user_id,post_id) VALUES(1,1)'),/scrap_forbidden/);
 sql.close();
});
test('board attachment limits reject excess and unauthorized files before storage charge',()=>{
 const sql=db();
 sql.exec('UPDATE boards SET upload_count=1,upload_bytes=4 WHERE id=2');
 assert.throws(()=>sql.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'large','large',5)"),/attachment_board_limit/);
 assert.throws(()=>sql.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,2,'wrong','wrong',1)"),/attachment_board_limit/);
 sql.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'valid','valid',4)");
 assert.throws(()=>sql.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) VALUES(1,1,'excess','excess',1)"),/attachment_board_limit/);
 assert.equal(sql.prepare('SELECT used_bytes FROM storage_quota WHERE id=1').get()!.used_bytes,4);
 sql.close();
});
test('registration default and profile privacy are safe defaults',()=>{
 const sql=db();
 assert.equal(sql.prepare("SELECT value FROM settings WHERE key='default_member_level'").get()!.value,'2');
 assert.equal(sql.prepare('SELECT profile_public FROM users WHERE id=1').get()!.profile_public,0);
 sql.close();
});
