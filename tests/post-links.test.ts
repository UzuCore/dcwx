import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {linkUrl,linkValues,linkMarkup,linkSlot,linkReadSql,linkEvent,recordLinkSql,LINK_DAILY_CAP} from '../src/post-links.ts';
import {draftPayload} from '../src/drafts.ts';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2),(2,'reader','reader@example.invalid','Reader','fixture','member',2),(3,'admin','admin@example.invalid','Admin','fixture','admin',10);INSERT INTO posts(id,board_id,author_id,title,body,link_1,link_2) VALUES(1,2,1,'Links','Body','https://example.invalid/a','https://example.invalid/b')");
 return db;
}
test('external links normalize only HTTP(S), reject credentials and controls, and preserve safe draft values',()=>{
 assert.equal(linkUrl('  HTTPS://example.invalid/a  '),'https://example.invalid/a');
 assert.equal(linkUrl(''),'');
 for(const bad of ['javascript:alert(1)','//example.invalid','https://user:pass@example.invalid','https://example.invalid\\a','https://example.invalid/\nfoo','data:text/html,hi','https://','https://example.invalid/'+ 'x'.repeat(2048)])assert.equal(linkUrl(bad),null,bad);
 assert.deepEqual(linkValues({link_1:'http://example.invalid'}),{link_1:'http://example.invalid/',link_2:''});
 assert.equal(linkValues({link_1:'javascript:1'}),null);
 const p={link_1:'https://example.invalid/?a=1&b=2',link_2:'',link_1_hits:9,link_2_hits:0};
 assert.deepEqual(linkValues({},p),{link_1:p.link_1,link_2:''});
 assert.ok(linkMarkup(p,'/board/free/post/1').includes('a=1&amp;b=2'));assert.ok(linkMarkup(p,'/board/free/post/1').includes('href="/board/free/post/1/link/1"'));
 assert.equal(draftPayload({title:'draft',link_1:'https://example.invalid/'})?.link_1,'https://example.invalid/');
 assert.equal(linkSlot('3'),null);
 assert.equal(linkEvent(1,1,600,'1:1:2',''),null);
 assert.equal(linkEvent(1,1,600,'','prefetch'),null);
 assert.equal(linkEvent(1,2,600,'1:1:2',''),'1:2:2');
});
test('link lookup respects secret, group, level and paid-read permissions without reading post body',()=>{
 const db=fixture();
 try{
  const read=(uid=0,admin=0,level=0)=>db.prepare(linkReadSql(1)).get(uid,admin,level,1,'free');
  assert.deepEqual({...read()},{id:1,board_id:2,url:'https://example.invalid/a'});
  db.exec('UPDATE posts SET secret=1 WHERE id=1');
  assert.equal(read(),undefined);assert.equal(read(2,0,2),undefined);assert.ok(read(1,0,2));assert.ok(read(3,1,10));
  db.exec('UPDATE posts SET secret=0 WHERE id=1; UPDATE boards SET read_level=2 WHERE id=2');
  assert.equal(read(),undefined);assert.ok(read(2,0,2));
  db.exec("UPDATE boards SET read_cost=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");
  assert.equal(read(2,0,2),undefined);assert.ok(read(1,0,2));assert.ok(read(3,1,10));
  db.exec('UPDATE board_groups SET members_only=1 WHERE id=1');
  assert.equal(read(1,0,2),undefined);assert.ok(read(3,1,10));
  db.exec('UPDATE posts SET deleted=1 WHERE id=1');
  assert.equal(read(3,1,10),undefined);
 }finally{db.close()}
});
test('link clicks have atomic daily accounting and never follow an edited destination',()=>{
 const db=fixture();
 try{
  const hit=db.prepare(recordLinkSql(1));
  assert.equal(hit.run(1,2,'https://example.invalid/a').changes,1);
  assert.equal(hit.run(1,2,'https://example.invalid/stale').changes,0);
  assert.equal(db.prepare('SELECT link_1_hits FROM posts WHERE id=1').get()?.link_1_hits,1);
  db.exec('UPDATE post_link_quota SET day=unixepoch()/86400,hits='+LINK_DAILY_CAP+' WHERE id=1');
  assert.equal(hit.run(1,2,'https://example.invalid/a').changes,0);
  db.exec("UPDATE posts SET link_1='https://example.invalid/new',link_1_hits=0 WHERE id=1; UPDATE post_link_quota SET day=0,hits=0 WHERE id=1");
  assert.equal(hit.run(1,2,'https://example.invalid/a').changes,0);
  assert.equal(hit.run(1,2,'https://example.invalid/new').changes,1);
  assert.equal(db.prepare(recordLinkSql(2)).run(1,2,'https://example.invalid/b').changes,1);
  assert.equal(db.prepare('SELECT hits FROM post_link_quota WHERE id=1').get()?.hits,2);
  db.exec('UPDATE posts SET deleted=1 WHERE id=1');
  assert.equal(hit.run(1,2,'https://example.invalid/new').changes,0);
 }finally{db.close()}
});
