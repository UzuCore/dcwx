import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {loadPageFrame,loadSearchFrame,sessionLookupSql} from '../src/page-data.ts';
import {postReadSql,detailQueries,detailCommentSql,detailInteractionSql} from '../src/post-read.ts';
import {latestPostsSql,latestCommentsSql,latestActivitySql} from '../src/activity-extras.ts';
import {profilePhoto} from './fixtures/profile-photo.mjs';
import {boardListScope,boardListFields,initialBoardListQuery,boardPageSnapshotQuery,parseBoardCursor} from '../src/board-list.ts';
import {groupGate} from '../src/group-access.ts';
import {searchQuery,searchStart} from '../src/search.ts';
import {galleryPageQuery,publicGalleryEnabled} from '../src/thumbnails.ts';
import {attachmentListSql} from '../src/storage.ts';
import {boardCandidatesSql,boardSearchClause,rankedOrderSql,DISCOVERY_WINDOW,type BoardOrder} from '../src/discovery.ts';
import {escapeLike,intRange} from '../src/security.ts';
import {postBottom} from '../src/post-list-markup.ts';
test('post detail neighbors follow pinned newest order with no secret, deleted, locked or orphan links',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2),(3,'reader','reader@invalid.test','Reader','fixture','member',2);INSERT INTO posts(id,board_id,author_id,title,body,pinned,secret,created_at) VALUES(10,2,2,'ten','body',0,0,300),(11,2,3,'eleven','body',0,0,100),(12,2,2,'twelve','body',0,1,500),(13,2,3,'thirteen','body',0,0,200),(14,2,2,'fourteen','body',0,0,400),(15,2,2,'fifteen','body',0,0,300),(16,2,3,'sixteen','body',0,0,600),(17,1,1,'other board','body',0,0,800);UPDATE posts SET pinned=1 WHERE id IN (11,14);UPDATE posts SET deleted=1 WHERE id=16");
  const get=(id:number,uid:number,admin:boolean,level:number,slug='free')=>{
   const q=detailQueries(slug,id,uid,admin,level).post;
   return db.prepare(q.sql).get(...q.args);
  };
  const pair=(id:number,uid:number,admin:boolean,level:number)=>{const row=get(id,uid,admin,level);return row?[row.previous_id,row.next_id]:null};
  function exercise(live:boolean){
   for(const [uid,admin,lvl] of [[0,false,0],[1,true,10],[2,false,2],[3,false,2]] as const){
    const order='p.pinned DESC,'+(live?'p.created_at DESC,':'')+'p.id DESC';
    const all=db.prepare('SELECT p.id FROM posts p JOIN users u ON u.id=p.author_id WHERE p.board_id=2 AND p.deleted=0 AND (?=1 OR p.secret=0 OR p.author_id=?) ORDER BY '+order).all(admin?1:0,uid).map(r=>Number(r.id));
    for(let i=0;i<all.length;i++)assert.deepEqual(pair(all[i],uid,admin,lvl),[all[i-1]??null,all[i+1]??null]);
   }
  }
  exercise(false);
  assert.deepEqual(pair(13,0,false,0),[15,10]);
  assert.deepEqual(pair(15,0,false,0),[11,13]); // pin boundary
  assert.equal(get(12,3,false,2),undefined);
  assert.equal(get(16,1,true,10),undefined);
  assert.equal(get(17,1,true,10),undefined);
  assert.equal(get(13,1,true,10,'notice'),undefined);
  db.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET read_cost=5 WHERE id=2");
  assert.deepEqual(pair(15,2,false,2),[14,12]);
  assert.deepEqual(pair(13,2,false,2),[null,null]); // locked current post
  assert.deepEqual(pair(13,0,false,0),[null,null]);
  db.exec("UPDATE boards SET read_cost=0,read_level=3 WHERE id=2");
  assert.equal(get(13,2,false,2),undefined);
  db.exec("UPDATE boards SET read_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1");
  assert.equal(get(13,2,false,2),undefined);
  db.exec("INSERT INTO group_members(group_id,user_id) VALUES(1,2)");
  assert.deepEqual(pair(15,2,false,2),[11,13]);
  db.exec("UPDATE board_groups SET members_only=0 WHERE id=1;PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;DROP TRIGGER legacy_live_release_activate;DROP TRIGGER legacy_service_board_policy_guard;INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES('fixture','free',2,'public','{}','[]');INSERT INTO legacy_live_releases(source,actor_id) VALUES('fixture',1);UPDATE posts SET author_id=999999 WHERE id=15");
  exercise(true);
  assert.deepEqual(pair(10,0,false,0),[11,13]);
  const q=detailQueries('free',10,0,false,0).post;
  const plan=db.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(x=>String(x.detail)).join('\n');
  assert.match(plan,/posts_board_idx/);assert.match(plan,/posts_board_chrono_idx/);assert.ok(!/USE TEMP B-TREE FOR ORDER BY/.test(plan),plan);
  const links=postBottom('free',11,13);assert.ok(links.includes('rel="prev" href="/board/free/post/11">이전글')&&links.includes('rel="next" href="/board/free/post/13">다음글'));
  assert.ok(!postBottom('free',null,null).includes('post-neighbors'));
 }finally{db.close()}
});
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
test('recent indexed boundary returns exactly the prior 500-candidate window on sparse IDs and restricted rows',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10);INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(3,'restricted',1,'Restricted',3,3);WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<900) INSERT INTO posts(id,board_id,author_id,title,body,secret) SELECT i*3,CASE WHEN i%5=0 THEN 2 ELSE 3 END,1,'Fixture','body',i%13=0 FROM n;WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<900) INSERT INTO comments(id,post_id,author_id,body,secret) SELECT i*5,i*3,1,'Fixture',i%17=0 FROM n;UPDATE posts SET deleted=1 WHERE id%21=0;UPDATE comments SET deleted=1 WHERE id%55=0");
  for(const c of [false,true])for(const before of [1,300,1500,2500,3500,Number.MAX_SAFE_INTEGER])for(const level of [0,3,10]){
   const a=db.prepare(latestActivitySql(c,false)).all(before,level,level),b=db.prepare(latestActivitySql(c,true)).all(before,level,level);
   assert.deepEqual(a,b);
  }
  db.exec("UPDATE boards SET read_cost=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");
  for(const c of [false,true])assert.deepEqual(db.prepare(latestActivitySql(c,false)).all(Number.MAX_SAFE_INTEGER,0,0),db.prepare(latestActivitySql(c,true)).all(Number.MAX_SAFE_INTEGER,0,0));
 }finally{db.close()}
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
test('detail child rows use exact read policy and match comment, file, interaction and cursor results',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2),(3,'reader','reader@invalid.test','Reader','fixture','member',2); INSERT INTO posts(id,board_id,author_id,title,body,secret) VALUES(1,2,2,'Public','body',0),(2,2,2,'Private','body',1); WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<75) INSERT INTO comments(id,post_id,author_id,body,secret) SELECT i,1,CASE WHEN i%2=0 THEN 2 ELSE 3 END,'Comment '||i,i%5=0 FROM n; INSERT INTO comments(id,post_id,author_id,body,secret) VALUES(100,2,2,'secret comment',1); INSERT INTO attachments(id,post_id,uploader_id,object_key,name,bytes) VALUES(1,1,2,'files/fixture','public.txt',100),(2,2,2,'files/private','private.txt',100); UPDATE attachments SET state='active'");
  const execute=(q:{sql:string;args:(string|number)[]}|null)=>q?db.prepare(q.sql).all(...q.args):[];
  const compare=(slug:string,id:number,uid:number,admin:boolean,lvl:number,after=0,before=0)=>{
   const q=detailQueries(slug,id,uid,admin,lvl,after,before),post=execute(q.post)[0],readable=!!post&&post.read_unlocked===1;
   assert.deepEqual(execute(q.comments),readable?db.prepare(detailCommentSql(after,before)).all(uid,admin?1:0,id,...(after||before?[after||before]:[])):[]);
   assert.deepEqual(execute(q.files),readable?db.prepare(attachmentListSql).all(id):[]);
   assert.deepEqual(execute(q.interactions),readable&&uid?db.prepare(detailInteractionSql).all(id,uid,id,uid):[]);
   for(const key of ['media','source','heldMedia','heldSource'] as const)assert.deepEqual(execute(q[key]),[]);
   return execute(q.comments);
  };
  for(const [uid,admin,lvl] of [[0,false,0],[1,true,10],[2,false,2],[3,false,2]] as const)for(const id of [1,2,99])for(const [after,before] of [[0,0],[25,0],[0,70]])compare('free',id,uid,admin,lvl,after,before);
  assert.equal(compare('free',1,0,false,0).length,60);
  assert.ok(compare('free',1,0,false,0).every(x=>x.secret===0));
  assert.ok(compare('free',2,3,false,2).length===0);assert.equal(compare('free',2,2,false,2).length,1);
  assert.deepEqual(compare('notice',1,1,true,10),[]);
  db.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET read_cost=5 WHERE id=2");
  assert.deepEqual(compare('free',1,3,false,2),[]);assert.ok(compare('free',1,2,false,2).length);
  db.exec("UPDATE boards SET read_cost=0,read_level=3 WHERE id=2");assert.deepEqual(compare('free',1,2,false,2),[]);
  db.exec("UPDATE boards SET read_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1");assert.deepEqual(compare('free',1,2,false,2),[]);
  db.exec("INSERT INTO group_members(group_id,user_id) VALUES(1,2)");assert.ok(compare('free',1,2,false,2).length);
  db.exec("UPDATE users SET active=0 WHERE id=2");assert.deepEqual(compare('free',1,2,false,2),[]);
  db.exec("UPDATE posts SET deleted=1 WHERE id=1");assert.deepEqual(compare('free',1,1,true,10),[]);
 }finally{db.close()}
});
test('filtered and deep board snapshots preserve ranked candidates, permission gates and both cursor segments',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10),(2,'member','member@invalid.test','Member','fixture','member',2); WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<700) INSERT INTO posts(id,board_id,author_id,title,body,category,pinned,secret,created_at) SELECT i,2,CASE WHEN i%2=0 OR i%23=0 THEN 1 ELSE 2 END,'Title '||i,CASE WHEN i%3=0 THEN 'Needle % body' ELSE 'other' END,CASE WHEN i%2=0 THEN 'A' ELSE 'B' END,i%23=0,i%17=0,1000-i FROM n; UPDATE posts SET deleted=1 WHERE id%11=0;UPDATE posts SET good_count=id%13,comment_count=id%7,view_count=id%19;UPDATE boards SET page_size=10 WHERE id=2");
  const compare=(admin:boolean,uid:number,lvl:number,live:boolean,options:{order:BoardOrder;mode:'all'|'title'|'body';q:string;category:string;page:unknown;cursor:string})=>{
   const q=boardPageSnapshotQuery('free',lvl,admin,uid,options)!;
   const actual=db.prepare(q.sql).all(...q.args).map(({sort_created,gallery_enabled,gallery_preview_json,...row})=>({...row,...(gallery_enabled?{gallery_preview_json}:{})}));
   const b=db.prepare('SELECT * FROM boards WHERE id=2').get() as any;
   const s=db.prepare("SELECT value FROM settings WHERE key='points_enabled'").get()?.value==='1',bodyAllowed=lvl>=b.read_level&&(admin||b.read_cost===0||!s);
   const group=db.prepare("SELECT members_only FROM board_groups WHERE id=1").get()?.members_only===1;
   if(lvl<b.list_level||(!admin&&(!b.enabled||(group&&!db.prepare('SELECT 1 FROM group_members WHERE group_id=1 AND user_id=?').get(uid))))||options.order!=='latest'&&(!bodyAllowed||(options.order==='views'&&(!b.enabled||group||b.list_level!==0||b.read_level!==0||(s&&b.read_cost!==0)||db.prepare("SELECT value FROM settings WHERE key='post_views_enabled'").get()?.value!=='1')))){assert.deepEqual(actual,[]);return}
   const scope=boardListScope(2,admin,uid);
   if(options.category){scope.where.push('p.category=?');scope.args.push(options.category)}
   if(options.q){const m=boardSearchClause(options.mode,bodyAllowed),pat='%'+escapeLike(options.q)+'%';scope.where.push(m.sql);scope.args.push(...Array(m.patterns).fill(pat))}
   const base='SELECT '+boardListFields+' FROM '+(options.order==='latest'?'posts p':'candidates k JOIN posts p ON p.id=k.id')+' JOIN users u ON u.id=p.author_id WHERE '+scope.where.join(' AND '),take=b.page_size+1,cursor=parseBoardCursor(options.cursor,live),p=intRange(options.page,1,options.order==='latest'?(cursor?1000000:500):Math.ceil(DISCOVERY_WINDOW/b.page_size),1);
   const fetchPage=(sql:string,order:string,args:(string|number)[],limit:number,offset?:number)=>{const query=sql+' ORDER BY '+order+' LIMIT ?'+(offset===undefined?'':' OFFSET ?');return db.prepare(bodyAllowed&&publicGalleryEnabled(b,s)?galleryPageQuery(query,order):query).all(...args,limit,...(offset===undefined?[]:[offset])).map(x=>({...x}))};
   let expected;
   if(options.order!=='latest')expected=fetchPage(boardCandidatesSql+base,'p.pinned DESC,'+rankedOrderSql(options.order),[2,...scope.args],take,(p-1)*b.page_size);
   else if(cursor){const dir=cursor.previous?'ASC':'DESC',comp=cursor.previous?'>':'<',sort=(live?'p.created_at '+dir+',':'')+'p.id '+dir;const seek=(pinned:number,id:number|null,count:number)=>fetchPage(base+' AND p.pinned=?'+(id===null?'':live?' AND (p.created_at,p.id)'+comp+'(?,?)':' AND p.id'+comp+'?'),sort,[...scope.args,pinned,...(id===null?[]:live?[cursor.createdAt,id]:[id])],count);expected=seek(cursor.pinned,cursor.id,take);const other=cursor.previous?(cursor.pinned===0?1:null):(cursor.pinned===1?0:null);if(other!==null&&expected.length<take)expected.push(...seek(other,null,take-expected.length))}
   else expected=fetchPage(base,'p.pinned DESC,'+(live?'p.created_at DESC,':'')+'p.id DESC',scope.args,take,(p-1)*b.page_size);
   assert.deepEqual(actual,expected);
  };
  const basic={order:'latest',mode:'all',q:'',category:'',page:1,cursor:''} as const;
  const exercise=(live:boolean)=>{
   for(const [admin,uid,lvl] of [[false,0,0],[false,2,2],[true,1,10]] as const){
    for(const order of ['latest','popular','comments','views'] as const)for(const page of [1,3,20,500,1001])compare(admin,uid,lvl,live,{...basic,order,page,category:'A'});
    for(const mode of ['all','title','body'] as const)compare(admin,uid,lvl,live,{...basic,mode,q:'Needle %',page:3});
    for(const cursor of (live?['n.1.950.50','p.0.995.5','n.0.800.200','p.1.500.500']:['n.1.50','p.0.695','n.0.500','p.1.500'])){
     compare(admin,uid,lvl,live,{...basic,cursor});
     compare(admin,uid,lvl,live,{...basic,cursor,category:'missing'});
     compare(admin,uid,lvl,live,{...basic,cursor,mode:'body',q:'Needle %'});
    }
    compare(admin,uid,lvl,live,{...basic,page:500,category:'missing'});
    for(const page of [19,20,21,50])compare(admin,uid,lvl,live,{...basic,page});
   }
  };
  exercise(false);
  db.exec("UPDATE settings SET value='1' WHERE key='post_views_enabled';UPDATE boards SET skin='gallery',gallery_preview=1,download_level=0 WHERE id=2");
  exercise(false);
  db.exec("UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET read_cost=5 WHERE id=2");exercise(false);
  db.exec("UPDATE boards SET read_cost=0,read_level=3 WHERE id=2");exercise(false);
  db.exec("UPDATE boards SET read_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1;INSERT INTO group_members VALUES(1,2)");exercise(false);
  db.exec("UPDATE board_groups SET members_only=0 WHERE id=1;PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;DROP TRIGGER legacy_live_release_activate;DROP TRIGGER legacy_service_board_policy_guard;INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES('fixture','free',2,'public','{}','[]');INSERT INTO legacy_live_releases(source,actor_id) VALUES('fixture',1)");exercise(true);
  // A historical orphan before the OFFSET must be excluded, not merely
  // dropped from the projected result after the page has been selected.
  db.exec('UPDATE posts SET author_id=999999 WHERE id IN (8,9,30,100,200,201,202,250,251,300,301,350)');
  exercise(true);
  const deep=boardPageSnapshotQuery('free',0,false,0,{...basic,page:20})!;
  assert.ok(db.prepare(deep.sql).all(...deep.args).length>0);
  assert.match(db.prepare('EXPLAIN QUERY PLAN '+deep.sql).all(...deep.args).map(x=>x.detail).join(' '),/posts_board_chrono_idx/);
  const indexColumns=db.prepare("SELECT name FROM pragma_index_xinfo('posts_board_chrono_idx') WHERE key=1 ORDER BY seqno").all().map(x=>x.name);
  assert.deepEqual(indexColumns,['board_id','pinned','created_at','id','secret','author_id','category']);
 }finally{db.close()}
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
