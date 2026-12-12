import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {guestAllowed,guestName,guestPassword,guestAuthorLabel} from '../src/guest-writing.ts';
import {hashPassword,verifyPassword,validEmail} from '../src/security.ts';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 return db;
}
test('guest fields and policies validate names and passwords without changing member authorization',()=>{
 const b={enabled:1,list_level:0,read_level:0,read_cost:0,secret_mode:1,guest_write:1,guest_comment:1,comments_enabled:1};
 assert.ok(guestAllowed(b,'write',true));assert.ok(guestAllowed(b,'comment',true));
 assert.ok(!guestAllowed({...b,guest_write:0},'write',false));
 assert.ok(!guestAllowed({...b,read_level:2},'comment',false));
 assert.ok(!guestAllowed({...b,read_cost:1},'write',true));
 assert.ok(guestAllowed({...b,read_cost:1},'write',false));
 assert.ok(!guestAllowed({...b,secret_mode:2},'write',false));
 assert.ok(!guestAllowed({...b,comments_enabled:0},'comment',false));
 assert.equal(guestName('  방문객  '),'방문객');
 assert.equal(guestName(''),null);assert.equal(guestName('a'.repeat(41)),null);assert.equal(guestName('a\u202eb'),null);
 assert.ok(guestAuthorLabel('<Guest>').includes('&lt;Guest&gt;'));
 assert.ok(!guestPassword('1234567'));assert.ok(guestPassword('12345678'));
 assert.ok(!validEmail('GUEST-WRITER@invalid.invalid'));
});
test('guest credentials are salted separately, sentinel has no sessions or points, and ordinary signup works',async()=>{
 const db=fixture();
 try{
  const first=await hashPassword('Fixture-pass-one'),second=await hashPassword('Fixture-pass-two'),third=await hashPassword('Fixture-pass-one');
  assert.notEqual(first,third);assert.ok(await verifyPassword('Fixture-pass-one',first));assert.ok(!await verifyPassword('Fixture-pass-two',first));
  const post=db.prepare("INSERT INTO posts(board_id,author_id,title,body,guest_name,guest_password_hash) VALUES(2,-1,'Guest','Body',?,?) RETURNING id");
  assert.throws(()=>post.get('Guest',first),/post_forbidden/);
  assert.equal(db.prepare('SELECT count(*) n FROM users WHERE id=-1').get()?.n,0);
  db.exec("UPDATE boards SET guest_write=1,guest_comment=1,write_points=10,comment_points=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");
  const id=Number(post.get('Guest',first)?.id);
  // Search by the displayed guest nickname, not the locked sentinel user.
  const {searchQuery}=await import('../src/search.ts');
  for(const query of ['Guest','!guest-writer']){
   const q=searchQuery({uid:0,admin:false,level:0},query,'author',501);
   const rows=db.prepare(q.sql).all(...q.args);
   if(query==='Guest')assert.ok(rows.some(r=>r.id===id&&r.display_name==='Guest'&&r.profile_public===0));
   else assert.ok(!rows.some(r=>r.id===id));
  }
  const comment=db.prepare("INSERT INTO comments(post_id,author_id,body,guest_name,guest_password_hash) VALUES(?,-1,'Guest comment','Other guest',?) RETURNING id");
  const cid=Number(comment.get(id,second)?.id);
  assert.ok(id>0&&cid>0);
  assert.equal(db.prepare('SELECT count(*) n FROM point_ledger WHERE user_id=-1').get()?.n,0);
  assert.throws(()=>db.exec("UPDATE users SET active=1 WHERE id=-1"),/guest_account_locked/);
  assert.throws(()=>db.exec("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES('fixture',-1,unixepoch()+60)"),/guest_account_locked/);
  assert.throws(()=>db.prepare('UPDATE posts SET guest_password_hash=? WHERE id=?').run(second,id),/guest_identity/);
  assert.throws(()=>db.prepare('UPDATE comments SET secret=1 WHERE id=?').run(cid),/comment_secret_immutable|guest_identity/);
  const member=db.prepare("INSERT INTO users(username,email,display_name,password_hash) VALUES('qa_guest_member','qa@example.invalid','Member','fixture') RETURNING id").get();
  assert.ok(Number(member?.id)>0);
  assert.throws(()=>db.exec("INSERT INTO users(username,email,display_name,password_hash) VALUES('conflict','guest-writer@invalid.invalid','Member','fixture')"),/UNIQUE|guest_account_locked/);
  db.exec('UPDATE boards SET read_cost=1 WHERE id=2');
  assert.throws(()=>post.get('Guest',first),/post_forbidden/);assert.throws(()=>comment.get(id,second),/comment_forbidden/);
  db.exec('UPDATE boards SET read_cost=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1');
  assert.throws(()=>post.get('Guest',first),/post_forbidden/);assert.throws(()=>comment.get(id,second),/comment_forbidden/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db.close()}
});
