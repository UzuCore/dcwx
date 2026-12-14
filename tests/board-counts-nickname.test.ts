import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {boardTotalQuery} from '../src/board-list.ts';
import {profileUpdateSql,nicknameAvailableAt,nicknameDays} from '../src/nickname.ts';
import {avatarMarkup} from '../src/profile-photo.ts';
import {activityTable,latestPostsSql} from '../src/activity-extras.ts';

const files=readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
const migrate=(db:DatabaseSync,name:string)=>db.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
test('additive migration backfills board totals and keeps them exact across post lifecycle and private scopes',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of files.filter(f=>f<'0065_board_counts_nickname.sql'))migrate(db,f);
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','admin',10),(2,'member','member@example.invalid','Member','fixture','member',2),(3,'reader','reader@example.invalid','Reader','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(10,2,2,'public','body',0),(11,2,2,'secret','body',1),(12,2,3,'other secret','body',1),(13,2,3,'deleted','body',0),(14,1,1,'notice','body',0); UPDATE posts SET deleted=1 WHERE id=13");
  const users=db.prepare("SELECT id,display_name,created_at FROM users ORDER BY id").all(),posts=db.prepare('SELECT * FROM posts ORDER BY id').all();
  migrate(db,'0065_board_counts_nickname.sql');
  assert.deepEqual(db.prepare("SELECT id,display_name,created_at FROM users ORDER BY id").all(),users);
  assert.deepEqual(db.prepare('SELECT * FROM posts ORDER BY id').all(),posts);
  const count=(slug:string,uid:number,admin=false,lvl=uid?2:0)=>{
   const q=boardTotalQuery(slug,lvl,admin,uid);
   return db.prepare(q.sql).get(...q.args)?.total;
  };
  const exact=()=>{
   for(const [slug,id] of [['free',2],['notice',1]] as const)for(const [uid,admin,lvl] of [[0,false,0],[1,true,10],[2,false,2],[3,false,2]] as const)
    assert.equal(count(slug,uid,admin,lvl),db.prepare('SELECT COUNT(*) AS n FROM posts WHERE board_id=? AND deleted=0 AND (?=1 OR secret=0 OR author_id=?)').get(id,admin?1:0,uid)?.n);
  };
  exact();assert.equal(count('free',0),1);assert.equal(count('free',2),2);assert.equal(count('free',3),2);assert.equal(count('free',1,true,10),3);
  db.exec("INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(15,2,2,'new post','body',0)");exact();
  db.exec('UPDATE posts SET deleted=1 WHERE id=15');exact();
  db.exec('UPDATE posts SET deleted=0 WHERE id=15');exact();
  db.exec('UPDATE posts SET secret=1 WHERE id=15');exact();
  db.exec('UPDATE posts SET author_id=3 WHERE id=15');exact();
  db.exec('UPDATE posts SET board_id=1 WHERE id=15');exact();
  db.exec('UPDATE posts SET secret=0 WHERE id=15');exact();
  db.exec('DELETE FROM posts WHERE id=15');exact();
  db.exec('DELETE FROM posts WHERE id=13');exact();
  db.exec('UPDATE boards SET list_level=3 WHERE id=2');assert.equal(count('free',2),undefined);
  db.exec('UPDATE boards SET list_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1');assert.equal(count('free',0),undefined);assert.equal(count('free',2),undefined);
  db.exec('INSERT INTO group_members(group_id,user_id) VALUES(1,2)');assert.equal(count('free',2),2);
  db.exec('UPDATE board_groups SET members_only=0 WHERE id=1;UPDATE boards SET enabled=0 WHERE id=2');assert.equal(count('free',0),undefined);assert.equal(count('free',1,true,10),3);
  assert.equal(count('missing',1,true,10),undefined);
  assert.ok(!db.prepare('SELECT 1 FROM board_post_totals WHERE total<0').get());
  const q=boardTotalQuery('free',2,false,2);
  assert.ok(db.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).some(r=>String(r.detail).includes('board_post_totals USING PRIMARY KEY')));
 }finally{db.close()}
});
test('nickname cooldown defaults to 30 days, is checked against current DB state, and does not block other profile edits',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of files)migrate(db,f);
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level,created_at) VALUES(1,'owner','owner@example.invalid','Owner','fixture','admin',10,unixepoch()),(2,'member','member@example.invalid','Member','fixture','member',2,unixepoch()),(3,'older','older@example.invalid','Older','fixture','member',2,unixepoch()-31*86400)");
  const update=(id:number,name:string,bio='bio')=>db.prepare(profileUpdateSql).get(name,bio,1,id,name);
  const read=(id:number)=>db.prepare('SELECT display_name,nickname_changed_at,bio,profile_public FROM users WHERE id=?').get(id)!;
  assert.equal(nicknameDays(undefined),30);assert.equal(nicknameDays('0'),0);assert.equal(nicknameDays('3650'),3650);assert.equal(nicknameDays('3651'),30);assert.equal(nicknameDays('invalid'),30);
  assert.equal(nicknameAvailableAt(100,200,30),200+30*86400);assert.equal(nicknameAvailableAt(100,200,0),0);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='nickname_change_days'").get()?.value,'30');
  assert.equal(update(2,'Changed'),undefined);assert.equal(read(2).display_name,'Member');assert.equal(read(2).nickname_changed_at,0);
  assert.ok(update(2,'Member','new bio'));assert.equal(read(2).bio,'new bio');assert.equal(read(2).nickname_changed_at,0);
  assert.ok(update(3,'First allowed'));const changed=Number(read(3).nickname_changed_at);assert.ok(changed>0);
  assert.equal(update(3,'Immediate second'),undefined);assert.ok(update(3,'First allowed','another bio'));assert.equal(read(3).nickname_changed_at,changed);
  db.exec("UPDATE settings SET value='0' WHERE key='nickname_change_days'");assert.ok(update(2,'Allowed now'));
  db.exec("UPDATE settings SET value='30' WHERE key='nickname_change_days'");assert.equal(update(2,'Locked again'),undefined);
  db.exec("UPDATE users SET display_name='Admin correction' WHERE id=2");assert.equal(read(2).display_name,'Admin correction');assert.ok(Number(read(2).nickname_changed_at)>0);assert.equal(update(2,'Locked after admin edit'),undefined);
  assert.ok(update(1,'Admin exempt'));
  db.exec("UPDATE users SET created_at=unixepoch()-50*86400,nickname_changed_at=unixepoch()-30*86400 WHERE id=2");assert.ok(update(2,'Allowed at boundary'));assert.equal(update(2,'Double change'),undefined);
 }finally{db.close()}
});
test('fallback avatars and latest article comment badges use local escaped markup',()=>{
 assert.match(avatarMarkup(-1,1),/anonymous-avatar/);assert.match(avatarMarkup(2,0),/anonymous-avatar/);assert.match(avatarMarkup(2,1),/src="\/profile-photo\/2"/);assert.match(avatarMarkup(2,2),/src="\/legacy-author-photo\/2"/);
 const html=activityTable([{id:2,title:'<script>title</script>',slug:'free',board_name:'Free',created_at:100,comment_count:3}]);
 assert.match(html,/&lt;script&gt;title&lt;\/script&gt;/);assert.match(html,/class="comment-count"[^>]*>\+3<\/span>/);assert.match(latestPostsSql,/p\.comment_count/);
});
