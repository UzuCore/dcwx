import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {draftId,draftPayload,draftRevision,draftInsertSql,draftUpdateSql,draftLoadSql,draftListSql,draftDeleteSql,draftPruneSql} from '../src/drafts.ts';
import {rssBoardSql,rssPostsSql,renderRss,shareTools,type FeedPost} from '../src/community-feed.ts';
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','member',2),(2,'reader','reader@example.invalid','Reader','fixture','member',2),(3,'admin','admin@example.invalid','Admin','fixture','admin',10)");
 return db;
}
test('draft payload is bounded, whitelisted, incomplete-safe and sanitized',()=>{
 assert.equal(draftId('a'.repeat(32)),'a'.repeat(32));assert.equal(draftId('g'.repeat(32)),null);
 assert.equal(draftRevision('0'),0);assert.equal(draftRevision('-1'),null);
 assert.deepEqual(draftPayload({title:'in progress',body:'',unknown:'discard',csrf:'secret'}),{title:'in progress',body:''});
 assert.equal(draftPayload({title:'',body:''}),null);
 assert.equal(draftPayload({title:'x',body:'x'.repeat(20001)}),null);
 assert.equal(draftPayload({title:'x',body:'y',secret:'2'}),null);
 const rich=draftPayload({title:'x',body_format:'html',body:'<p>Hello<script>alert(1)</script><img src="https://evil.invalid/x"></p>'});
 assert.equal(rich?.body,'<p>Hello</p>');
});
test('draft ownership, board, reply context, revision, quota and expiry are isolated',()=>{
 const db=fixture(),id='a'.repeat(32),payload=JSON.stringify({title:'Draft',body:'private body'}),now=Math.floor(Date.now()/1000);
 try{
  assert.equal(db.prepare(draftInsertSql).get(id,1,2,0,'Draft',payload)?.revision,1);
  assert.equal(db.prepare(draftInsertSql).get(id,2,2,0,'Other',payload),undefined);
  assert.equal(db.prepare(draftListSql).all(1,2,0,now-60).length,1);
  for(const [uid,board,reply] of [[2,2,0],[1,1,0],[1,2,42]])assert.equal(db.prepare(draftLoadSql).get(id,uid,board,reply,now-60),undefined);
  assert.equal(db.prepare(draftLoadSql).get(id,1,2,0,now-60)?.payload,payload);
  assert.equal(db.prepare(draftUpdateSql).get('Other',payload,id,2,2,0,1,now-60),undefined);
  assert.equal(db.prepare(draftUpdateSql).get('Old',payload,id,1,2,0,0,now-60),undefined);
  const revised=JSON.stringify({body:'changed'});
  assert.equal(db.prepare(draftUpdateSql).get('New',revised,id,1,2,0,1,now-60)?.revision,2);
  assert.equal(db.prepare(draftDeleteSql).get(id,1,2,0,1),undefined);
  assert.equal(db.prepare('SELECT used_bytes FROM draft_storage').get()?.used_bytes,Buffer.byteLength(revised)+512);
  assert.equal(db.prepare(draftLoadSql).get(id,1,2,0,now+5),undefined);
  assert.equal(db.prepare(draftPruneSql).run(now+5).changes,1);
  assert.equal(db.prepare('SELECT used_bytes FROM draft_storage').get()?.used_bytes,0);
 }finally{db.close()}
});
test('share exposes a single action with status and updated fallback script',()=>{
 const html=shareTools('/board/free/post/1');
 assert.ok(html.includes('data-share>공유')&&html.includes('data-share-status')&&html.includes('/share.js?v=3'));
 assert.ok(!html.includes('data-copy-link')&&!html.includes('주소 복사'));
});
test('RSS public-only gates and XML/HTML escaping',()=>{
 const db=fixture();
 try{
  db.exec("INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(3,'locked',1,'Locked',0,2),(4,'paid',1,'Paid',0,0),(5,'disabled',1,'Disabled',0,0);UPDATE boards SET enabled=0 WHERE id=5;UPDATE boards SET read_cost=5 WHERE id=4;UPDATE settings SET value='1' WHERE key='points_enabled';INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(1,2,1,'Public <&>','<script>hello</script>',0),(2,2,1,'Private','secret marker',1),(3,3,3,'Locked','locked marker',0),(4,4,3,'Paid','paid marker',0),(5,5,3,'Disabled','hidden marker',0),(6,2,1,'Deleted','deleted marker',0);UPDATE posts SET deleted=1 WHERE id=6");
  const rows=db.prepare(rssPostsSql(false)).all() as unknown as FeedPost[];
  assert.deepEqual(rows.map(x=>x.id),[1]);assert.equal(db.prepare(rssBoardSql).get('locked'),undefined);
  assert.equal(db.prepare(rssBoardSql).get('paid'),undefined);assert.equal(db.prepare(rssBoardSql).get('disabled'),undefined);
  assert.deepEqual(db.prepare(rssPostsSql(true)).all(2).map(x=>x.id),[1]);
  const xml=renderRss('https://fixture.invalid','Site & name','/',rows);
  assert.ok(xml.includes('Public &lt;&amp;&gt;'));assert.ok(xml.includes('&amp;lt;script&amp;gt;'));
  assert.ok(!xml.includes('<script>')&&!xml.includes('secret marker')&&!xml.includes('paid marker'));
  db.exec("UPDATE board_groups SET members_only=1 WHERE id=1");assert.equal(db.prepare(rssPostsSql(false)).all().length,0);
 }finally{db.close()}
});
