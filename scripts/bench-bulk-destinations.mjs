// Compare destination previews against dev.132 using disposable SQLite data.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {bulkDestinations} from '../src/admin-bulk.ts';
const baseline=process.argv[2]??'8392f3d71bc95d61e1eb6d3647b0274192381c35';
assert.match(baseline,/^[a-f0-9]{7,40}$/);
const source=execFileSync('git',['show',baseline+':src/admin-bulk.ts'],{encoding:'utf8'}).replace("'./security.ts'",JSON.stringify(new URL('../src/security.ts',import.meta.url).href));
const before=(await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'))).bulkDestinations;
const sql=new DatabaseSync(':memory:');
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa-admin','admin@example.invalid','Fixture','fixture','admin',10); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50) INSERT INTO posts(id,board_id,author_id,title,body) SELECT i,2,1,'QA '||i,'fixture' FROM n; WITH RECURSIVE n(i) AS (SELECT 3 UNION ALL SELECT i+1 FROM n WHERE i<100) INSERT INTO boards(id,slug,group_id,name) SELECT i,'qa-'||i,1,'QA '||i FROM n; WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5) INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes) SELECT p.id,1,'qa-'||p.id||'-'||i,'file',i*100 FROM posts p CROSS JOIN n; UPDATE attachments SET state='active'");
 const db={prepare(query){const stmt=sql.prepare(query);return {bind(...args){return {async all(){return {results:stmt.all(...args)}}}}}}};
 const ids=Array.from({length:50},(_,i)=>i+1),results=[];
 for(const boards of [2,4,10,20,50,100]){
  sql.prepare('UPDATE boards SET enabled=(id<=?)').run(boards);
  for(const count of [1,10,50]){
   const selected=ids.slice(0,count),funcs=[before,(db,ids)=>bulkDestinations(db,ids,boards)];
   const expected=await before(db,selected);assert.deepEqual(await bulkDestinations(db,selected,boards),expected);
   const times=[[],[]];
   for(let i=0;i<5;i++)for(const f of funcs)await f(db,selected);
   for(let i=0;i<21;i++)for(const k of i%2?[1,0]:[0,1]){const start=performance.now();for(let j=0;j<10;j++)await funcs[k](db,selected);times[k].push((performance.now()-start)/10)}
   const [a,b]=times.map(x=>x.sort((a,b)=>a-b)[10]);
   results.push({boards,posts:count,destinations:expected.length,beforeMs:+a.toFixed(4),afterMs:+b.toFixed(4),improvementPercent:+((1-b/a)*100).toFixed(2)});
  }
 }
 // File count and size, pending uploads, deleted or secret posts, and policy changes.
 for(const change of ["UPDATE boards SET upload_count=4 WHERE id=3","UPDATE boards SET upload_bytes=400 WHERE id=4","UPDATE boards SET secret_mode=0 WHERE id=5","UPDATE posts SET secret=1 WHERE id=50","UPDATE boards SET read_level=2 WHERE id=2","UPDATE attachments SET state='pending' WHERE post_id=50 AND bytes=500","UPDATE attachments SET state='active' WHERE post_id=50 AND bytes=500","UPDATE posts SET deleted=1 WHERE id=50"]){
  sql.exec(change);assert.deepEqual(await bulkDestinations(db,ids,100),await before(db,ids),change);
 }
 console.log(JSON.stringify({fixturePosts:50,attachments:250,samples:21,policyParity:true,results},null,2));
}finally{sql.close()}
