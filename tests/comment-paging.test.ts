import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {commentPaging,parseCommentPaging,commentPage,commentPageLimitSql} from '../src/comment-paging.ts';
import {detailQueries,detailCommentSql} from '../src/post-read.ts';

test('comment page settings default to enabled and 100; malformed inputs cannot bypass the limit',()=>{
 assert.deepEqual(commentPaging({}),{enabled:true,size:100});
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const put=db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const limit=db.prepare('SELECT '+commentPageLimitSql+' AS n');
  assert.equal(limit.get()!.n,101);
  for(const raw of ['','0','-1','1001','1.5','1e2',' 100','00100','bad','9999999999999','1 OR 1=1']){
   assert.equal(parseCommentPaging('1',raw||'invalid',{}),null);
   put.run('comment_page_size',raw);
   assert.equal(commentPaging({comment_page_size:raw}).size,100);
   assert.equal(limit.get()!.n,101);
  }
  for(const raw of ['1','25','100','1000','0025']){
   assert.deepEqual(parseCommentPaging('1',raw,{}),{enabled:true,size:Number(raw)});
   put.run('comment_page_size',raw);
   assert.equal(limit.get()!.n,Number(raw)+1);
  }
  put.run('comment_paging_enabled','0');assert.equal(limit.get()!.n,1001);
  put.run('comment_paging_enabled','invalid');put.run('comment_page_size','25');assert.equal(limit.get()!.n,26);
  assert.equal(parseCommentPaging('2','100',{}),null);
  assert.deepEqual(parseCommentPaging('','',{comment_paging_enabled:'0',comment_page_size:'50'}),{enabled:false,size:50});
 }finally{db.close()}
});

test('cursor pagination preserves order, hides excess rows, and recovers empty pages',()=>{
 const url='/board/free/post/1',s={},rows=Array.from({length:205},(_,i)=>({id:3*i+1}));
 const first=commentPage(rows.slice(0,101),0,0,s,url);
 assert.equal(first.items.length,100);assert.match(first.nav,/comments_after=298#comments/);assert.doesNotMatch(first.nav,/comments_before=/);
 const second=commentPage(rows.slice(100,201),298,0,s,url);
 assert.deepEqual(second.items,rows.slice(100,200));assert.match(second.nav,/comments_before=301#comments/);assert.match(second.nav,/comments_after=598#comments/);
 const last=commentPage(rows.slice(200),598,0,s,url);assert.equal(last.items.length,5);assert.doesNotMatch(last.nav,/comments_after=/);
 const back=commentPage(rows.slice(0,200).reverse().slice(0,101),0,601,s,url);
 assert.deepEqual(back,second);
 assert.equal(commentPage(rows.slice(0,100),0,0,s,url).nav,'');
 assert.match(commentPage([],9999,0,s,url).nav,/처음 댓글/);
 const unpaged=commentPage(rows,0,0,{comment_paging_enabled:'0',comment_page_size:'25'},url);
 assert.deepEqual(unpaged.items,rows);assert.equal(unpaged.nav,'');
 const huge=commentPage(Array.from({length:1001},(_,i)=>({id:i+1})),0,0,{comment_paging_enabled:'0'},url);
 assert.equal(huge.items.length,1000);assert.match(huge.nav,/comments_after=1000#comments/);
});

test('live detail queries obey saved page settings while retaining authorization and indexed cursor order',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'owner','owner@invalid.test','Owner','fixture','admin',10); INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'Pagination fixture','body'); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1120) INSERT INTO comments(id,post_id,author_id,body,secret) SELECT i,1,1,'Comment '||i,i%10=0 FROM n; UPDATE comments SET deleted=1 WHERE id%19=0");
  const query=(after=0,before=0,admin=false)=>{const q=detailQueries('free',1,admin?1:0,admin,admin?10:0,after,before).comments;return db.prepare(q.sql).all(...q.args) as {id:number;secret:number}[]};
  const visible=db.prepare('SELECT id FROM comments WHERE post_id=1 AND deleted=0 AND secret=0 ORDER BY id').all().map(x=>x.id);
  const put=db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const check=(s:Record<string,string>,after=0,before=0)=>{
   const rows=query(after,before),page=commentPage(rows,after,before,s,'/board/free/post/1'),cfg=commentPaging(s),size=cfg.enabled?cfg.size:1000;
   const expected=before?visible.filter(x=>Number(x)<before).slice(-size):visible.filter(x=>Number(x)>after).slice(0,size);
   assert.deepEqual(page.items.map(x=>x.id),expected);assert.ok(rows.every(x=>x.secret===0));return page;
  };
  const first=check({});assert.equal(first.items.length,100);check({},first.items.at(-1)!.id);
  put.run('comment_page_size','37');
  const small=check({comment_page_size:'37'});assert.equal(small.items.length,37);check({comment_page_size:'37'},0,200);
  put.run('comment_paging_enabled','0');const all=check({comment_paging_enabled:'0',comment_page_size:'37'});assert.equal(all.items.length,visible.length);assert.equal(all.nav,'');
  assert.equal(query(0,0,true).length,1001);
  const plan=db.prepare('EXPLAIN QUERY PLAN '+detailCommentSql(50,0)).all(0,0,1,50).map(x=>x.detail).join(' ');
  assert.match(plan,/comments_post_idx/);
  db.exec('UPDATE boards SET read_level=3 WHERE id=2');assert.deepEqual(query(),[]);assert.equal(query(0,0,true).length,1001);
 }finally{db.close()}
});
