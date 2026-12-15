import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {homeConfig,validHomeConfig,homeQueries,loadHomeRows,homeFeed,boardRecentQuery,boardRecentFeed,boardCandidatesSql,boardOrder,rankedOrderSql,boardSearchClause,DISCOVERY_WINDOW,type HomeRow,type BoardRecentRow} from '../src/discovery.ts';
import {searchQuery} from '../src/search.ts';
import {loadHomeContent,loadHomeSnapshot} from '../src/home-page-data.ts';
import {loadPageFrame} from '../src/page-data.ts';
import {published,publishedMenu} from '../src/site-content.ts';
import {layout,table} from '../src/views.ts';
import {attachmentRows,attachmentTable} from '../src/attachment-view.ts';
import {profilePhoto} from './fixtures/profile-photo.mjs';
import {pageAssets,pageAssetFallbacks,stalePageAsset} from '../src/page-assets.ts';
import {decodePhoto,decodeStoredPhoto} from '../src/profile-photo.ts';

test('signed-in header embeds only the validated own avatar with stable dimensions',()=>{
 const v={id:2,username:'member',display_name:'Member',role:'member' as const,level:2,active:1,has_photo:1,avatar_data:profilePhoto,avatar_mime:'image/webp'};
 const avatar='src="data:image/webp;base64,'+profilePhoto+'"';
 const page=layout('Home','',v,'token','DCWX',[]);
 assert.ok(page.includes(avatar)&&page.includes('width="26" height="26"')&&page.includes('decoding="sync"'));
 assert.ok(!page.includes('src="/profile-photo/2"'));
 assert.ok(!layout('Home','',null,'token','DCWX',[]).includes(avatar));
 assert.ok(!layout('Home','',{...v,avatar_mime:'image/svg+xml'},'token','DCWX',[]).includes('src="data:image/'));
 assert.ok(!layout('Home','',{...v,avatar_data:'invalid'},'token','DCWX',[]).includes('src="data:image/'));
});

test('selected DCWX logo preserves the site-name setting and admin layout',()=>{
 const home=layout('Home','',null,'token','DCWX',[]);
 assert.ok(home.includes('<a href="/" class="brand"><span class="brand-art" data-brand-relay data-brand-source="/dcwx-brand.svg?v=2"><img class="dcwx-brand" src="/dcwx-brand-poster.svg?v=2"'));
 assert.ok(home.includes('data-brand-motion-toggle hidden')&&!home.includes('<canvas class="dcwx-relay"'));
 assert.ok(home.includes('alt="DCWX"'));
 assert.ok(!home.includes('class="header-search"')&&home.includes('href="/search"'));
 const other=layout('Home','',null,'token','Other & Name',[]);
 assert.ok(!other.includes('class="dcwx-brand"')&&!other.includes('data-brand-motion-toggle')&&other.includes('Other &amp; Name'));
 const admin=layout('Admin','',null,'token','DCWX',[],true,'/admin');
 assert.ok(!admin.includes('class="dcwx-brand"')&&!admin.includes('data-brand-motion-toggle')&&admin.includes('class="brand-mark"'));
});
test('immutable asset manifest accepts only exact same-origin public fingerprints',()=>{
 const h='1'.repeat(24),paths={style:'/cb-static/style-'+h+'.css',admin:'/cb-static/admin-'+h+'.css',appearance:'/cb-static/appearance-'+h+'.js',brand:'/cb-static/dcwx-brand-'+h+'.svg',poster:'/cb-static/dcwx-brand-poster-'+h+'.svg',crowd:'/cb-static/crowd-'+h+'.js'};
 assert.deepEqual(pageAssets(JSON.stringify(paths)),paths);
 for(const key of Object.keys(paths))assert.deepEqual(pageAssets(JSON.stringify({...paths,[key]:'https://example.invalid/x'})),pageAssetFallbacks);
 assert.deepEqual(pageAssets('null'),pageAssetFallbacks);assert.deepEqual(pageAssets('bad'),pageAssetFallbacks);
 for(const key of Object.keys(paths) as (keyof typeof paths)[])assert.equal(stalePageAsset(paths[key]),pageAssetFallbacks[key]);
 assert.equal(stalePageAsset('/cb-static/private-'+h+'.js'),null);assert.equal(stalePageAsset('/cb-static/style-'+h+'.css/evil'),null);
 const html=layout('Home','',null,'token','DCWX',[],false,'/',false,[],pageAssets(JSON.stringify(paths)));
 for(const key of ['style','appearance','brand','poster','crowd'] as const)assert.ok(html.includes(paths[key]));
 assert.ok(!html.includes(paths.admin)&&html.includes('rel="icon"'));
});
test('photo read uses canonical base64 only and preserves exact raster data',()=>{
 assert.deepEqual(Buffer.from(decodePhoto(profilePhoto)!),Buffer.from(profilePhoto,'base64'));
 assert.deepEqual(Buffer.from(decodeStoredPhoto(profilePhoto,'image/webp')!),Buffer.from(profilePhoto,'base64'));
 assert.equal(decodeStoredPhoto(profilePhoto,'image/png'),null);
 const base='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
 const padded=profilePhoto.endsWith('==')?2:profilePhoto.endsWith('=')?1:0;
 if(padded){const i=profilePhoto.length-padded-1,alias=profilePhoto.slice(0,i)+base[base.indexOf(profilePhoto[i])+1]+profilePhoto.slice(i+1);assert.equal(decodePhoto(alias),null);assert.equal(decodeStoredPhoto(alias,'image/webp'),null);}
 for(const invalid of [' '+profilePhoto,profilePhoto+'\n',profilePhoto.slice(0,-1),'*'+profilePhoto.slice(1)]){assert.equal(decodePhoto(invalid),null);assert.equal(decodeStoredPhoto(invalid,'image/webp'),null);}
});

test('imported and newly uploaded attachments share one table without exposing hidden files or editor images',()=>{
 const url='/board/free/post/1',old={id:7,kind:'file' as const,ordinal:1,status:'verified_local',name:'original<&>.zip',bytes:35000000,available:1,alt:null,image_mime:null,inline_id:null,description:'old <description>'};
 const normal={id:7,name:'new.txt',bytes:123,image_mime:null,description:'new description',download_count:2};
 const originals=[old,{...old,id:8,name:'hidden.zip',hidden:1},{...old,id:9,name:'missing.zip',available:0,bytes:null},{...old,id:10,kind:'image' as const,name:'inline.png'}];
 const guest={download:true,manage:false,manageOriginal:false};
 const rows=attachmentRows([normal],originals,url,'fixture',guest),html=attachmentTable(rows);
 assert.equal(rows.length,3);
 assert.equal((html.match(/<table role="table">/g)||[]).length,1);
 assert.ok(html.includes('attachment-list')&&html.includes('data-attachment="name"')&&html.includes('data-attachment="size"'));
 assert.ok(html.includes(url+'/archive/7')&&html.includes(url+'/attachments/7'));
 assert.ok(html.includes('original&lt;&amp;&gt;.zip')&&!html.includes('old &lt;description&gt;')&&!html.includes('new description')&&html.includes('35,000,000 B'));
 assert.ok(html.includes('missing.zip')&&html.includes('원본 미확보'));
 assert.ok(!html.includes('hidden.zip')&&!html.includes('inline.png')&&!html.includes('/archive/9')&&!html.includes('data-attachment="manage"')&&!html.includes('>관리</th>'));
 const owner=attachmentTable(attachmentRows([normal],originals,url,'fixture',{download:true,manage:true,manageOriginal:true}));
 assert.ok(owner.includes(url+'/archive/8/restore')&&!owner.includes('/description')&&!owner.includes('설명 수정')&&!owner.includes('new description'));
 assert.ok(owner.includes(url+'/archive/7/delete')&&owner.includes(url+'/attachments/7/delete')&&!owner.includes('href="'+url+'/archive/8"'));
 assert.ok(owner.includes('data-attachment="manage"')&&owner.includes('>관리</th>'));
 const locked=attachmentTable(attachmentRows([normal],originals,url,'fixture',{...guest,download:false}));
 assert.ok(!locked.includes('href=')&&locked.includes('new.txt'));
 const held=attachmentTable(attachmentRows([],originals,url,'fixture',{...guest,heldAdmin:true,postId:1}));
 assert.ok(held.includes('/admin/posts/1/original-file/7')&&!held.includes('/attachments/'));
});

test('public layout scopes navigation, board breadcrumbs and compact tables to community pages',()=>{
 const board={slug:'free',name:'Free <board>'},viewer={id:2,username:'reader',display_name:'Reader',role:'member' as const,level:2,active:1};
 const body=layout('Post','<p>Fixture</p>',null,'csrf','Fixture',[board],false,'/board/free/post/1');
 assert.match(body,/data-page-kind="post"/);
 assert.match(body,/<div class="crumb"><a class="" href="\/">홈<\/a> <span aria-hidden="true">\/<\/span> <a class="" href="\/board\/free">Free &lt;board&gt;<\/a> <span aria-hidden="true">\/<\/span> Post<\/div>/);
 assert.ok(!layout('Denied','',null,'csrf','Fixture',[],false,'/board/free/post/1').includes('href="/board/free"'));
 const member=layout('포인트 내역','Fixture',viewer,'csrf','Fixture',[board],false,'/account/points');
 assert.ok(!member.includes('class="header-search"')&&member.includes('href="/search"'));
 assert.match(member,/class="member-navigation"/);assert.match(member,/href="\/account\/points" class="active" aria-current="page"/);
 assert.ok(member.includes('/account/mail-preferences'));
 const admin=layout('관리자','Fixture',{...viewer,role:'admin'},'csrf','Fixture',[],true,'/admin');
 assert.ok(!admin.includes('class="header-search"')&&!admin.includes('class="member-navigation"')&&!admin.includes('data-page-kind='));
 const compact=table(['번호','제목','작성자','날짜'],[['1','Title','Reader','Date']],'board',[true]);
 assert.match(compact,/data-table="board"/);assert.match(compact,/class="pinned-row"/);assert.equal((compact.match(/role="cell"/g)||[]).length,4);
 assert.ok(!table(['제목'],[['Title']]).includes('community-table'));
});

test('only administrators get the online activity link in both account menus',()=>{
 const member={id:2,username:'reader',display_name:'Reader',role:'member' as const,level:10,active:1},admin={...member,role:'admin' as const};
 for(const viewer of [null,member,admin]){
  const isAdmin=viewer?.role==='admin';
  for(const path of ['/','/account','/account/online']){
   const html=layout('Fixture','',viewer,'csrf','Fixture',[],false,path);
   const dropdown=html.match(/<div class="account-panel">([\s\S]*?)<\/details>/)?.[1]??'';
   const side=html.match(/<nav class="member-navigation"[^>]*>([\s\S]*?)<\/nav>/)?.[1]??'';
   assert.equal(dropdown.includes('href="/account/online"'),isAdmin);
   assert.equal(side.includes('href="/account/online"'),isAdmin&&path.startsWith('/account'));
   if(isAdmin&&path==='/account/online'){
    assert.match(dropdown,/href="\/account\/online" class="active" aria-current="page"/);
    assert.match(side,/href="\/account\/online" class="active" aria-current="page"/);
   }
  }
 }
 const console=layout('Admin','',admin,'csrf','Fixture',[],true,'/admin');
 assert.ok(console.includes('href="/account/online"'));
});

test('public main navigation omits home, polls and online while preserving logo, boards and admin access',()=>{
 const boards=[{slug:'notice',name:'공지사항'},{slug:'free',name:'자유게시판'}],member={id:2,username:'reader',display_name:'Reader',role:'member' as const,level:2,active:1},admin={...member,role:'admin' as const};
 for(const viewer of [null,member,admin]){
  for(const path of ['/','/board/free','/polls','/online','/login','/latest','/latest-comments']){
   const html=layout('Fixture','',viewer,'csrf','Fixture',boards,false,path,false,[{id:1,title:'Custom',href:'/content/custom'}]);
   const nav=html.match(/<div class="public-nav">([\s\S]*?)<\/div><\/nav>/)?.[1];
   assert.ok(nav);
   const links=Array.from(nav.matchAll(/href="([^"]+)"/g),m=>m[1]);
   assert.deepEqual(links,['/board/notice','/board/free','/content/custom','/latest','/search',...(viewer?.role==='admin'?['/admin']:[])]);
   assert.match(nav,/<span>공지<\/span>/);assert.match(nav,/<span>자게<\/span>/);assert.match(nav,/<span>최근글<\/span>/);
   if(path.startsWith('/latest'))assert.match(nav,/href="\/latest" class="active" aria-current="page"/);
   assert.ok(html.includes('<a href="/" class="brand">'));
  }
 }
 const console=layout('Admin','',admin,'csrf','Fixture',[],true,'/admin');
 assert.ok(console.includes('href="/admin/polls"')&&console.includes('class="nav-pill"'));
});

function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@example.invalid','Owner','fixture','admin',10),(2,'reader','reader@example.invalid','Reader','fixture','member',2);INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(3,'restricted',1,'Restricted',0,3),(4,'hidden',1,'Hidden',3,3),(5,'paid',1,'Paid',0,0),(6,'disabled',1,'Disabled',0,0);UPDATE boards SET enabled=0 WHERE id=6;UPDATE boards SET read_cost=5 WHERE id=5;UPDATE settings SET value='1' WHERE key='points_enabled'");
 db.exec("INSERT INTO posts(id,board_id,author_id,title,body,category,secret,pinned,created_at) VALUES(1,2,1,'Public <title>','Needle','QA',0,1,100),(2,2,1,'Secret title','Needle','QA',1,0,101),(3,3,1,'Restricted title','Needle','QA',0,1,102),(4,4,1,'Hidden title','Needle','QA',0,1,103),(5,5,1,'Paid title','Needle','QA',0,1,104),(6,6,1,'Disabled title','Needle','QA',0,1,105),(7,2,1,'Deleted title','Needle','QA',0,1,106),(8,2,1,'Latest public','Needle','Other',0,0,200);UPDATE posts SET deleted=1 WHERE id=7;UPDATE posts SET good_count=3,comment_count=2 WHERE id=1;UPDATE posts SET good_count=9 WHERE id IN (3,4,5,6,7)");
 return db;
}
function rows(db:DatabaseSync,level:number){
 return homeQueries(homeConfig({}),level).flatMap(q=>db.prepare(q.sql).all(...q.args)) as unknown as HomeRow[];
}
test('home config is allowlisted; disabled panels skip DB entirely',async()=>{
 const c=homeConfig({});
 assert.equal(c.home_items,'5');
 assert.equal(validHomeConfig({...c,home_items:'100000'}),null);
 assert.equal(validHomeConfig({...c,home_layout:'<script>'}),null);
 const disabled=homeConfig({...c,home_latest:'0',home_popular:'0',home_notice:'0'});
 assert.deepEqual(homeQueries(disabled,0),[]);
 assert.deepEqual(await loadHomeRows({} as D1Database,disabled,0),[]);
 assert.equal(homeFeed(disabled,[]),'');
});
test('home respects current board permission, secret, paid and deleted state across sections',()=>{
 const db=fixture(),r=rows(db,0);
 assert.deepEqual(r.filter(x=>x.section==='latest').map(x=>x.id),[8,1]);
 assert.deepEqual(r.filter(x=>x.section==='popular').map(x=>x.id),[1]);
 assert.deepEqual(r.filter(x=>x.section==='notice').map(x=>x.id),[1]);
 assert.ok(rows(db,10).some(x=>x.id===3));
 assert.ok(!rows(db,10).some(x=>[2,5,6,7].includes(x.id)));
 const html=homeFeed(homeConfig({}),r);
 assert.ok(html.includes('Public &lt;title&gt;')&&!html.includes('Public <title>')&&!html.includes('Secret title'));
 assert.equal((html.match(/class="comment-count"[^>]*>\+2<\/span>/g)||[]).length,3);
 assert.ok(!html.includes('class="comment-count" aria-label="댓글 0개"'));
 const recent=boardRecentQuery(homeConfig({}),0,[1,2])!;
 const boardHtml=boardRecentFeed(db.prepare(recent.sql).all(...recent.args) as unknown as BoardRecentRow[]);
 assert.ok(/class="comment-count"[^>]*>\+2<\/span>/.test(boardHtml));
 db.exec("UPDATE boards SET read_level=4 WHERE id=2");
 assert.equal(rows(db,0).length,0);
 db.exec("UPDATE settings SET value='0' WHERE key='points_enabled'");
 assert.ok(rows(db,0).some(x=>x.id===5));db.close();
});
test('board recent panels are independent, bounded, permission checked and linked',()=>{
 const db=fixture(),config=homeConfig({});
 try{
  db.exec("INSERT INTO board_groups(id,name,members_only) VALUES(2,'Private',1);INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(7,'private',2,'Private Board',0,0),(8,'quiet',1,'Quiet & board',0,0);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(9,7,1,'Private group title','hidden'),(10,8,1,'Quiet <title>','body');WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<700) INSERT INTO posts(id,board_id,author_id,title,body) SELECT 1000+i,2,1,'fixture','body' FROM n");
  const ids=[1,2,3,4,5,6,7,8],q=boardRecentQuery(config,0,ids)!;
  const recent=db.prepare(q.sql).all(...q.args) as unknown as BoardRecentRow[];
  assert.deepEqual(recent.map(x=>x.board_id).sort((a,b)=>a-b),[1,2,8]);
  assert.deepEqual(JSON.parse(recent.find(x=>x.board_id===2)!.entries_json).map((x:{id:number})=>x.id),[1700,1699,1698,1697,1696]);
  assert.equal(JSON.parse(recent.find(x=>x.board_id===1)!.entries_json).length,0);
  assert.equal(JSON.parse(recent.find(x=>x.board_id===8)!.entries_json)[0].id,10);
  assert.ok(!rows(db,0).some(x=>x.id===10),'quiet board is outside global latest window');
  assert.match(db.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(x=>x.detail).join(' '),/posts_board_recent_idx/);
  const html=boardRecentFeed(recent);
  assert.ok(html.includes('href="/board/quiet"')&&html.includes('href="/board/quiet/post/10"')&&html.includes('Quiet &amp; board')&&html.includes('Quiet &lt;title&gt;'));
  assert.ok(!html.includes('Secret title')&&!html.includes('Private group title')&&!html.includes('Deleted title'));
  const member=boardRecentQuery(config,3,ids)!;
  assert.deepEqual((db.prepare(member.sql).all(...member.args) as unknown as BoardRecentRow[]).map(x=>x.board_id).sort((a,b)=>a-b),[1,2,3,4,8]);
  db.exec("UPDATE boards SET read_level=9 WHERE id=8;UPDATE settings SET value='0' WHERE key='points_enabled'");
  const changed=db.prepare(q.sql).all(...q.args) as unknown as BoardRecentRow[];
  assert.ok(!changed.some(x=>x.board_id===8)&&changed.some(x=>x.board_id===5));
  const subset=boardRecentQuery(config,0,[2,2,-1,0,NaN])!;
  assert.deepEqual(db.prepare(subset.sql).all(...subset.args).map(x=>x.board_id),[2]);
  assert.equal(boardRecentQuery({...config,home_latest:'0'},0,ids),null);
  assert.equal(boardRecentFeed([]),'');
 }finally{db.close()}
});
test('home content combines feed, promotions and menu into one bounded D1 call',async()=>{
 const sql=fixture();
 try{
  sql.exec("INSERT INTO site_content(kind,slug,title,body,href,enabled,min_level,sort_order,starts_at,ends_at,updated_by) VALUES('banner','qa-banner','Banner','Body','/board/free',1,0,1,0,0,1),('banner','qa-locked','Locked banner','Hidden','/board/free',1,4,2,0,0,1),('popup','qa-popup','Popup','Body','/',1,0,1,0,0,1),('popup','qa-expired','Expired','Hidden','/',1,0,2,0,10,1),('menu','qa-menu','Menu','','/board/free',1,0,1,0,0,1),('menu','qa-hidden','Hidden menu','','/board/hidden',1,0,2,0,0,1)");
  let trips=0,queries=0;
  type Stmt={query:string;args:(string|number)[]};
  const read=(s:Stmt)=>{queries++;return {results:sql.prepare(s.query).all(...s.args)}};
  const fake={
   prepare(query:string){return {bind(...args:(string|number)[]){return {query,args,async all(){trips++;return read({query,args})}}}}},
   async batch(statements:Stmt[]){trips++;return statements.map(read)}
  } as unknown as D1Database;
  const config=homeConfig({}),ts=100,level=0;
  const old={banners:await published(fake,'banner',level,ts,4),popups:await published(fake,'popup',level,ts,3),menus:await publishedMenu(fake,level,ts),rows:await loadHomeRows(fake,config,level)};
  assert.equal(trips,4);const beforeQueries=queries;trips=queries=0;
  const next=await loadHomeContent(fake,config,level,ts,true,[1,2,3,4,5,6]);
  const {boardRows,...common}=next;
  assert.deepEqual(common,old);assert.equal(trips,1);assert.equal(queries,beforeQueries+1);
  assert.deepEqual(boardRows.map(x=>x.board_id).sort((a,b)=>a-b),[1,2]);
  assert.deepEqual(JSON.parse(boardRows.find(x=>x.board_id===2)!.entries_json).map((x:{id:number})=>x.id),[8,1]);
  assert.equal(next.banners.length,1);assert.equal(next.popups.length,1);assert.equal(next.menus.length,1);
  trips=queries=0;
  const disabled=await loadHomeContent(fake,homeConfig({...config,home_latest:'0',home_popular:'0',home_notice:'0'}),level,ts,false);
  assert.deepEqual(disabled,{banners:[],popups:[],menus:[],rows:[],boardRows:[]});assert.equal(trips,0);
 }finally{sql.close()}
});
test('discovery and ranking candidates use bounded indexes and retain older notices',()=>{
 const db=fixture();
 db.exec("WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<700) INSERT INTO posts(id,board_id,author_id,title,body) SELECT 1000+i,2,1,'fixture','fixture' FROM n");
 const q=homeQueries(homeConfig({}),0);
 const plan=q.map(x=>db.prepare('EXPLAIN QUERY PLAN '+x.sql).all(...x.args).map(r=>String(r.detail)).join(' ')).join(' ');
 assert.match(plan,/posts_moderation_idx/);assert.match(plan,/posts_public_notice_idx/);
 assert.ok(rows(db,0).some(x=>x.id===1&&x.section==='notice'));
 const ranked=boardCandidatesSql+'SELECT p.id FROM candidates c JOIN posts p ON p.id=c.id ORDER BY '+rankedOrderSql('popular');
 const list=db.prepare(ranked).all(2);assert.equal(list.length,DISCOVERY_WINDOW);
 assert.ok(list.every(r=>Number(r.id)>1000));
 assert.match(db.prepare('EXPLAIN QUERY PLAN '+ranked).all(2).map(r=>r.detail).join(' '),/posts_board_recent_idx/);
 assert.equal(boardOrder('bad'),null);
 assert.equal(boardSearchClause('body',false).sql,'0');assert.equal(boardSearchClause('all',false).patterns,1);assert.equal(boardSearchClause('all',true).patterns,2);
 db.close();
});
test('single-transport home snapshot matches live settings, visibility and all feed switches',async()=>{
 const sql=fixture();
 try{
  sql.exec("INSERT INTO board_groups(id,name,members_only) VALUES(2,'Private',1);INSERT INTO boards(id,slug,group_id,name) VALUES(7,'private',2,'Private');INSERT INTO group_members(group_id,user_id) VALUES(2,2);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(20,7,2,'Private group','body');INSERT INTO site_content(kind,slug,title,body,href,enabled,min_level,sort_order,starts_at,ends_at,updated_by) VALUES('banner','qa-banner','Banner','Body','/board/free',1,0,1,0,0,1),('popup','qa-popup','Popup','Body','/',1,0,1,0,0,1),('menu','qa-menu','Menu','','/board/free',1,0,1,0,0,1)");
  let calls=0;
  const fake={prepare(query:string){return {query,args:[],bind(...args:(string|number)[]){return {query,args}}}},async batch(stmts:{query:string;args:(string|number)[]}[]){calls++;return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}))}} as unknown as D1Database;
  const set=sql.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  for(const content of ['0','1'])for(const switches of [0,1,2,3,4,5,6,7])for(const take of ['5','8','10']){
   set.run('site_content_enabled',content);set.run('home_latest',String(switches&1));set.run('home_popular',String((switches>>1)&1));set.run('home_notice',String((switches>>2)&1));set.run('home_items',take);
   for(const [uid,admin,level] of [[0,false,0],[2,false,2],[1,true,10]] as const){
    const frame=await loadPageFrame(fake,level,admin,false,undefined,uid);
    const expected=await loadHomeContent(fake,homeConfig(frame.settings),level,100,content==='1',frame.boards.map(x=>x.id));
    const before=calls,{frame:actualFrame,...actual}=await loadHomeSnapshot(fake,level,admin,uid,100);
    assert.equal(calls,before+1);assert.deepEqual(actualFrame.settings,frame.settings);assert.deepEqual(actualFrame.boards,frame.boards);assert.deepEqual(actual,expected);
   }
  }
  set.run('home_layout','bad');set.run('home_items','900000');set.run('home_latest','0');
  const prior=await loadPageFrame(fake,0,false);
  const {frame,...actual}=await loadHomeSnapshot(fake,0,false,0,100);
  assert.deepEqual(actual,await loadHomeContent(fake,homeConfig(prior.settings),0,100,true,prior.boards.map(x=>x.id)));
  sql.exec("DELETE FROM settings WHERE key IN ('home_layout','home_items','home_latest','home_popular','home_notice')");
  const missing=await loadPageFrame(fake,0,false);
  const {frame:unused,...defaults}=await loadHomeSnapshot(fake,0,false,0,100);
  assert.deepEqual(defaults,await loadHomeContent(fake,homeConfig(missing.settings),0,100,true,missing.boards.map(x=>x.id)));
 }finally{sql.close()}
});
test('new search filters preserve literal and permission conditions',()=>{
 const db=fixture(),actor={uid:2,admin:false,level:2};
 const ids=(filters:{category?:string;since?:number})=>{const q=searchQuery(actor,'Needle','body',501,'',filters);return db.prepare(q.sql).all(...q.args).map(r=>r.id);};
 assert.deepEqual(ids({category:'QA'}),[1]);assert.deepEqual(ids({since:150}),[8]);assert.deepEqual(ids({category:"' OR 1=1 --"}),[]);db.close();
});
