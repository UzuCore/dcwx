// In-process actual Worker + large synthetic SQLite fixture. All data and
// requests are local; no Cloudflare usage, no real users, no production DB.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url),{build}=createRequire(req.resolve('wrangler/package.json'))('esbuild');
const bundled=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'))).default;
const db=new DatabaseSync(':memory:');
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@example.invalid','Fixture','!fixture','admin',10); UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','download_counts_enabled','popular_search_enabled'); BEGIN; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body,created_at) SELECT i,2,1,'Synthetic '||i,CASE WHEN i%200=0 THEN 'load-marker' ELSE 'ordinary' END||printf('%0256d',i),1700000000+i FROM n; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<50000) INSERT INTO comments(id,post_id,author_id,body,created_at) SELECT i,CASE WHEN i<=10000 THEN 100000 ELSE i END,1,'Synthetic comment '||i,1700000000+i FROM n; COMMIT;");
 let queries=0,trips=0;
 const run=(s)=>{assert.match(s.sql.trim(),/^(?:SELECT|WITH)\b/i,'Unexpected write in read-only load');queries++;return db.prepare(s.sql).all(...s.args)};
 function prepared(sql,args=[]){const s={sql,args,bind(...a){return prepared(sql,a)},async all(){trips++;return {results:run(s),success:true}},async first(){trips++;return run(s)[0]??null},async run(){throw Error('Writes forbidden in load rehearsal')}};return s}
 const DB={prepare:prepared,async batch(stmts){trips++;return stmts.map(s=>({results:run(s),success:true}))}};
 const cases=[['/',200],['/board/free',200],['/board/free?cursor=n.0.99950',200],['/search?q=load-marker',200],['/board/free/post/100000',200],['/latest-comments',200],['/admin',403]];
 const read=async ([path,status])=>{
  const start=performance.now(),r=await worker.fetch(new Request('https://fixture.invalid'+path,{headers:{Purpose:'prefetch','Sec-Purpose':'prefetch',Cookie:'cb_csrf='+'a'.repeat(64)}}),{DB,DEVELOPMENT_PREVIEW:'1'},{waitUntil(){}});
  const body=await r.text();assert.equal(r.status,status,path);assert.ok(body.length>10&&r.headers.get('cache-control')?.includes('no-store'),path);
  assert.ok(body.length<500000,'Bounded rendered page '+path);return performance.now()-start;
 };
 for(const c of cases)await read(c);
 for(const count of [100,500,1000]){
  queries=trips=0;const start=performance.now(),times=(await Promise.all(Array.from({length:count},(_,i)=>read(cases[i%cases.length])))).sort((a,b)=>a-b),elapsed=performance.now()-start;
  console.log(JSON.stringify({posts:100000,comments:50000,commentsOnHotPost:10000,logicalClients:count,passed:times.length,elapsedMs:elapsed,requestsPerSecond:count*1000/elapsed,p50Ms:times[Math.floor(count*.5)],p95Ms:times[Math.floor(count*.95)],D1Transports:trips,SQLStatements:queries,rssBytes:process.memoryUsage().rss}));
 }
 assert.equal(db.prepare('SELECT COUNT(*) n FROM posts').get().n,100000);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM comments').get().n,50000);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
}finally{db.close()}
