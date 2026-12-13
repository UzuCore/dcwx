import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {loadPageFrame,loadSearchFrame,sessionLookupSql} from '../src/page-data.ts';
import {postReadSql} from '../src/post-read.ts';
import {latestPostsSql,latestCommentsSql} from '../src/activity-extras.ts';
import {profilePhoto} from './fixtures/profile-photo.mjs';
import {boardListScope,boardListFields,initialBoardListQuery} from '../src/board-list.ts';
import {groupGate} from '../src/group-access.ts';
import {searchQuery,searchStart} from '../src/search.ts';
import {galleryPageQuery,publicGalleryEnabled} from '../src/thumbnails.ts';
test('page frame batches current settings, level-filtered navigation, groups and exact board',async()=>{
 const sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO boards(id,slug,group_id,name,list_level) VALUES(3,'members',1,'Members',2),(4,'hidden',1,'Hidden',0);UPDATE boards SET enabled=0 WHERE id=4");
 let calls=0,queries=0;
 const db={prepare:(query:string)=>({query,args:[],bind(...args:any[]){return {query,args};}}),batch:async(stmts:any[])=>{calls++;queries+=stmts.length;return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}));}} as unknown as D1Database;
 const home=await loadPageFrame(db,0,false,true);
 assert.equal(calls,1);assert.equal(queries,3);assert.equal(home.settings.site_content_enabled,'0');assert.ok(home.groups.length);assert.ok(!home.boards.some(b=>b.slug==='members'||b.slug==='hidden'));
 const frame=await loadPageFrame(db,2,false,false,'members');
 assert.equal(calls,2);assert.equal(queries,6);assert.equal(frame.board?.slug,'members');assert.ok(frame.boards.some(b=>b.slug==='members'));
 assert.equal((await loadPageFrame(db,2,false,false,'hidden')).board,null);
 assert.equal((await loadPageFrame(db,10,true,false,'hidden')).board?.slug,'hidden');
 sql.exec("UPDATE boards SET list_level=3 WHERE slug='members';UPDATE settings SET value='1' WHERE key='site_content_enabled'");
 const changed=await loadPageFrame(db,2,false);
 assert.equal(changed.settings.site_content_enabled,'1');assert.ok(!changed.boards.some(b=>b.slug==='members'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@invalid.test','Fixture','!fixture','admin',10);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1501,2,1,'Fixture','Fixture')");
 let priorCalls=calls,priorQueries=queries;
 const search=await loadSearchFrame(db,0,false,0,true);
 assert.equal(calls,priorCalls+1);assert.equal(queries,priorQueries+3);assert.equal(search.maxId,1501);
 assert.ok(!search.searchBoards.some(b=>b.slug==='hidden'||b.slug==='members'));
 assert.deepEqual(search.searchBoards,search.boards);
 priorCalls=calls;priorQueries=queries;
 const admin=await loadSearchFrame(db,10,true,1,true);
 assert.equal(calls,priorCalls+1);assert.equal(queries,priorQueries+4);assert.equal(admin.maxId,1501);
 assert.ok(admin.searchBoards.some(b=>b.slug==='hidden'));assert.ok(!admin.boards.some(b=>b.slug==='hidden'));
 priorCalls=calls;priorQueries=queries;
 const next=await loadSearchFrame(db,0,false,0,false);
 assert.equal(calls,priorCalls+1);assert.equal(queries,priorQueries+2);assert.equal(next.maxId,0);
 sql.close();
});
test('board scope checks current membership once and preserves cursor, pinned and secret filtering',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body,pinned,secret) VALUES(1,2,1,'Secret','x',0,1),(2,2,2,'Own','x',0,1),(3,2,1,'Public','x',0,0),(4,2,1,'Pinned','x',1,0)");
  const select=(board:number,admin:boolean,uid:number,filter='',args:number[]=[])=>{
   const scope=boardListScope(board,admin,uid);
   const old=['p.board_id=?','p.deleted=0','EXISTS(SELECT 1 FROM boards b WHERE b.id=p.board_id AND '+groupGate('b.group_id','?','?=1')+')',...(!admin?['(p.secret=0 OR p.author_id=?)']:[])];
   const prefix='SELECT p.id FROM posts p WHERE ',suffix=filter+' ORDER BY p.pinned DESC,p.id DESC LIMIT 3';
   const actual=db.prepare(prefix+scope.where.join(' AND ')+suffix).all(...scope.args,...args);
   const prior=db.prepare(prefix+old.join(' AND ')+suffix).all(board,admin?1:0,uid,...(!admin?[uid]:[]),...args);
   assert.deepEqual(actual,prior);
   return actual.map(r=>r.id);
  };
  assert.deepEqual(select(2,false,0),[4,3]);
  assert.deepEqual(select(2,false,2),[4,3,2]);
  assert.deepEqual(select(2,false,2,' AND p.pinned=0 AND p.id<?',[4]),[3,2]);
  assert.deepEqual(select(2,true,0),[4,3,2]);
  db.exec('UPDATE board_groups SET members_only=1 WHERE id=1');
  assert.deepEqual(select(2,false,2),[]);
  db.exec('INSERT INTO group_members(group_id,user_id) VALUES(1,2)');
  assert.deepEqual(select(2,false,2),[4,3,2]);
  db.exec('UPDATE users SET active=0 WHERE id=2');
  assert.deepEqual(select(2,false,2),[]);
  assert.deepEqual(select(2,true,0),[4,3,2]);
 }finally{db.close()}
});
test('activity and post detail share one frame transport with unchanged access gates',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'Public','body'),(2,2,2,'Secret','body');UPDATE posts SET secret=1 WHERE id=2;INSERT INTO comments(id,post_id,author_id,body) VALUES(1,1,2,'visible comment')");
  let calls=0;const db={prepare:(query:string)=>({query,args:[],bind(...args:any[]){return {query,args}}}),batch:async(stmts:any[])=>{calls++;return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))}} as unknown as D1Database;
  for(const activity of [latestPostsSql,latestCommentsSql]){
   const previous=calls,params=[Number.MAX_SAFE_INTEGER,0,0];
   const frame=await loadPageFrame(db,0,false,false,undefined,0,[db.prepare(activity).bind(...params)]);
   assert.equal(calls,previous+1);assert.deepEqual(frame.extra[0].results,sql.prepare(activity).all(...params));assert.equal(frame.extra[0].results.length,1);
  }
  const detail=async(uid:number,admin:boolean,level:number,id:number,slug='free')=>{
   const previous=calls,frame=await loadPageFrame(db,level,admin,false,slug,uid,[db.prepare(postReadSql('slug',true)).bind(uid,admin?1:0,id,slug,level,level)]);
   assert.equal(calls,previous+1);
   const prior=frame.board?sql.prepare(postReadSql('id',true)).get(uid,admin?1:0,id,frame.board.id,level,level):undefined;
   assert.deepEqual(frame.extra[0].results[0],prior);
   return frame.extra[0].results[0];
  };
  assert.ok(await detail(0,false,0,1));assert.equal(await detail(0,false,0,2),undefined);assert.ok(await detail(2,false,2,2));assert.ok(await detail(1,true,10,2));assert.equal(await detail(0,false,0,1,'notice'),undefined);
  sql.exec("UPDATE boards SET read_cost=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");assert.equal((await detail(0,false,0,1))?.read_unlocked,0);
  sql.exec("UPDATE boards SET read_cost=0,read_level=3 WHERE id=2");assert.equal(await detail(2,false,2,1),undefined);
  sql.exec('UPDATE boards SET read_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1');assert.equal(await detail(2,false,2,1),undefined);
  sql.exec('INSERT INTO group_members VALUES(1,2)');assert.ok(await detail(2,false,2,1));
  sql.exec('UPDATE posts SET deleted=1 WHERE id=1');assert.equal(await detail(2,false,2,1),undefined);
 }finally{sql.close()}
});
test('media session lookup drops photo join but preserves live authentication',()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'member','member@invalid.test','Member','fixture','member',2);INSERT INTO sessions VALUES('token',1,200)");
  sql.prepare('INSERT INTO profile_photos(user_id,data_base64,bytes) VALUES(1,?,?)').run(profilePhoto,Buffer.from(profilePhoto,'base64').length);
  const full=sql.prepare(sessionLookupSql(true)),media=sql.prepare(sessionLookupSql(false));
  const {has_photo,avatar_data,avatar_mime,...user}=full.get('token',100)!;
  assert.equal(has_photo,1);assert.equal(avatar_data,profilePhoto);assert.equal(avatar_mime,'image/webp');assert.deepEqual({...media.get('token',100)},user);
  assert.ok(!sessionLookupSql(false).includes('profile_photos'));
  for(const statement of [full,media]){assert.equal(statement.get('invalid',100),undefined);assert.equal(statement.get('token',200),undefined);}
  sql.exec('UPDATE users SET active=0 WHERE id=1');assert.equal(full.get('token',100),undefined);assert.equal(media.get('token',100),undefined);
 }finally{sql.close()}
});
test('initial board page shares the frame transport and matches old list, gallery and permission gates',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2);WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<75) INSERT INTO posts(id,board_id,author_id,title,body,pinned,secret,created_at) SELECT i,2,CASE WHEN i%2=0 OR i%7=0 THEN 1 ELSE 2 END,'Fixture '||i,'body',i%7=0,i%3=0,1000-i FROM n;UPDATE posts SET deleted=1 WHERE id%11=0;UPDATE boards SET page_size=50 WHERE id=2");
  let calls=0;const fake={prepare(query:string){return {query,args:[],bind(...args:(string|number)[]){return {query,args}}}},async batch(stmts:{query:string;args:(string|number)[]}[]){calls++;return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))}} as unknown as D1Database;
  const compare=async(uid:number,admin:boolean,level:number,slug='free')=>{
   const q=initialBoardListQuery(slug,level,admin,uid),before=calls;
   const frame=await loadPageFrame(fake,level,admin,false,slug,uid,[fake.prepare(q.sql).bind(...q.args)]);
   assert.equal(calls,before+1);
   const actual=frame.extra[0].results.map(({sort_created,gallery_enabled,gallery_preview_json,...row})=>({...row,...(gallery_enabled?{gallery_preview_json}:{} )}));
   const b=frame.board;
   if(!b||b.list_level>level){assert.deepEqual(actual,[]);return;}
   const scope=boardListScope(b.id,admin,uid),order=b.legacy_live?'p.pinned DESC,p.created_at DESC,p.id DESC':'p.pinned DESC,p.id DESC';
   const old='SELECT '+boardListFields+' FROM posts p JOIN users u ON u.id=p.author_id WHERE '+scope.where.join(' AND ')+' ORDER BY '+order+' LIMIT ? OFFSET ?';
   const expected=sql.prepare(publicGalleryEnabled(b,frame.settings.points_enabled==='1')?galleryPageQuery(old,order):old).all(...scope.args,b.page_size+1,0);
   assert.deepEqual(actual,expected.map(x=>({...x})));
   return actual;
  };
  await compare(0,false,0);await compare(2,false,2);await compare(1,true,10);await compare(0,false,0,'missing');
  sql.exec("UPDATE boards SET skin='gallery',gallery_preview=1,download_level=0 WHERE id=2");
  sql.exec("INSERT INTO attachments(id,post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(1,74,1,'files/qa','fixture.webp',100,'image/webp'),(2,75,2,'files/qa-secret','secret.webp',100,'image/webp');UPDATE attachments SET state='active'");
  await compare(0,false,0);await compare(1,true,10);
  const galleryRows=await compare(1,true,10);
  assert.ok(galleryRows?.some(x=>x.id===74&&x.gallery_preview_json));
  assert.ok(galleryRows?.some(x=>x.id===75&&!x.gallery_preview_json));
  sql.exec("UPDATE boards SET read_cost=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");
  await compare(0,false,0);
  sql.exec("UPDATE boards SET list_level=3 WHERE id=2");await compare(2,false,2);await compare(1,true,10);
  sql.exec("UPDATE boards SET list_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1");await compare(0,false,0);await compare(2,false,2);
  sql.exec("INSERT INTO group_members VALUES(1,2)");await compare(2,false,2);
  sql.exec("UPDATE users SET active=0 WHERE id=2");await compare(2,false,2);
  sql.exec("UPDATE boards SET enabled=0 WHERE id=2");await compare(0,false,0);await compare(1,true,10);
  // Seed only release metadata for chronological order; actual release
  // authorization is tested separately by the legacy import suite.
  sql.exec("PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;DROP TRIGGER legacy_live_release_activate;DROP TRIGGER legacy_service_board_policy_guard;INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES('fixture','free',2,'public','{}','[]');INSERT INTO legacy_live_releases(source,actor_id) VALUES('fixture',1);");
  const chronological=await compare(1,true,10);
  assert.equal(chronological?.[0].id,7);
 }finally{sql.close()}
});
test('first search window and fixed cursor share frame without changing bounded results',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'reader','reader@invalid.test','Reader','fixture','member',2);INSERT INTO posts(id,board_id,author_id,title,body,secret,category) VALUES(499,2,1,'Needle','body',0,'A'),(500,2,1,'Needle','body',0,'A'),(501,2,2,'Needle','Needle',1,'B'),(1501,2,1,'Needle','Needle',0,'A')");
  let calls=0;const fake={prepare(query:string){return {query,args:[],bind(...args:(string|number)[]){return {query,args}}}},async batch(stmts:{query:string;args:(string|number)[]}[]){calls++;return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))}} as unknown as D1Database;
  for(const actor of [{uid:0,admin:false,level:0},{uid:2,admin:false,level:2},{uid:1,admin:true,level:10}])for(const mode of ['all','title','body','author'] as const)for(const before of [null,1001,501]){
   const q=searchQuery(actor,'Needle',mode,before,'free',{category:'A'}),count=calls,frame=await loadSearchFrame(fake,actor.level,actor.admin,actor.uid,before===null,[fake.prepare(q.sql).bind(...q.args)]);
   assert.equal(calls,count+1);
   const old=searchQuery(actor,'Needle',mode,before??searchStart(frame.maxId),'free',{category:'A'});
   assert.deepEqual(frame.extra[0].results,sql.prepare(old.sql).all(...old.args));
   assert.match(sql.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(x=>x.detail).join(' '),/SEARCH p USING INTEGER PRIMARY KEY/);
  }
  sql.exec('DELETE FROM posts');
  const q=searchQuery({uid:0,admin:false,level:0},'Needle','all',null);
  assert.deepEqual(sql.prepare(q.sql).all(...q.args),[]);
 }finally{sql.close()}
});
