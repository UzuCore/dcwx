// Read-only production metadata and realistic isolated SQLite data.
// Never execute non-SELECT statements remotely. Only aggregate metrics leave
// this process, not returned rows, source bodies or member information.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadPageFrame} from '../src/page-data.ts';
import {detailQueries,detailCommentSql,detailInteractionSql} from '../src/post-read.ts';
import {attachmentListSql} from '../src/storage.ts';
import {liveArchivePresentationSql,liveArchiveSourceSql,renderArchivePresentation} from '../src/legacy-archive.ts';
import {renderBody} from '../src/editor.ts';
import {boardPageSnapshotQuery,boardListScope,boardListFields,parseBoardCursor} from '../src/board-list.ts';
import {boardCandidatesSql,boardSearchClause,rankedOrderSql,DISCOVERY_WINDOW} from '../src/discovery.ts';
import {galleryPageQuery,publicGalleryEnabled} from '../src/thumbnails.ts';
import {escapeLike,intRange} from '../src/security.ts';
import {searchQuery} from '../src/search.ts';
import {latestActivitySql} from '../src/activity-extras.ts';
const remote=process.argv.includes('--remote'),actor={uid:0,admin:false,level:0};
const experiments=process.argv.includes('--experiments'),rows=100000;
let sql,calls=0,queries=0,reads=0,writes=0,dbms=0;
if(!remote){
 sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("BEGIN; INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@invalid.test','Fixture','fixture','admin',10); INSERT INTO boards(id,slug,group_id,name,skin,gallery_preview,download_level,page_size) VALUES(3,'photo',1,'Photos','gallery',1,0,50); UPDATE boards SET page_size=50 WHERE id=2; WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<"+rows+") INSERT INTO posts(id,board_id,author_id,title,body,category,pinned,secret,created_at) SELECT i,CASE WHEN i%3=0 THEN 3 ELSE 2 END,1,CASE WHEN i%29=0 THEN 'rare needle '||i ELSE 'patch fixture '||i END,printf('%.*c',1024,'x')||CASE WHEN i%31=0 THEN ' needle body' ELSE '' END,CASE WHEN i%3=0 THEN 'Photo' ELSE 'QA' END,i%997=0,i%17=0,100000-i FROM n; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000) INSERT INTO comments(id,post_id,author_id,body,secret) SELECT i,1,1,'Fixture comment '||i,i%17=0 FROM n; UPDATE posts SET deleted=1 WHERE id%113=0; UPDATE posts SET good_count=id%23 WHERE id>99000; COMMIT");
}
function bound(s){
 assert.match(s.query,/^(SELECT|WITH)\b/i);assert.ok(!/;/.test(s.query));
 let i=0;const query=s.query.replace(/\?/g,()=>{const v=s.args[i++];assert.ok(typeof v==='string'||Number.isSafeInteger(v));return typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'";});
 assert.equal(i,s.args.length);return query;
}
const db={prepare(query){return {query,args:[],bind(...args){return {query,args}}}},async batch(stmts){
 calls++;queries+=stmts.length;
 if(!remote)return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}));
 const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','cloudboard-db','--config','wrangler.preview.jsonc','--remote','--command',stmts.map(bound).join(';\n'),'--json'],{encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
 assert.equal(r.status,0,'remote SELECT failed');const out=JSON.parse(r.stdout);assert.equal(out.length,stmts.length);
 for(const x of out){assert.ok(x.success&&x.meta.rows_written===0&&x.meta.changed_db===false);reads+=x.meta.rows_read??0;writes+=x.meta.rows_written;dbms+=x.meta.timings?.sql_duration_ms??x.meta.duration??0}
 return out;
}};
const stmt=(q)=>db.prepare(q.sql).bind(...q.args),plain=a=>a.map(x=>({...x}));
const detail=async newer=>{
 const slug=remote?'patch':'free',id=remote?93:1,q=detailQueries(slug,id,0,false,0);
 if(newer){
  const keys=['post','comments','files','media','source'],f=await loadPageFrame(db,0,false,false,slug,0,keys.map(k=>stmt(q[k])));
  assert.ok(f.board&&f.extra[0].results[0]?.read_unlocked);
  return f.extra.map(r=>plain(r.results));
 }
 const f=await loadPageFrame(db,0,false,false,slug,0,[stmt(q.post)]),p=f.extra[0].results[0];assert.ok(p?.read_unlocked);
 const statements=[db.prepare(detailCommentSql(0,0)).bind(0,0,id),db.prepare(attachmentListSql).bind(id)];
 if(p.legacy_original)statements.push(db.prepare(liveArchivePresentationSql).bind(0,0,0,slug,id),db.prepare(liveArchiveSourceSql).bind(0,0,0,slug,id));
 const result=await db.batch(statements);
 return [plain(f.extra[0].results),plain(result[0].results),plain(result[1].results),plain(result[2]?.results??[]),plain(result[3]?.results??[])];
};
const base={order:'latest',mode:'all',q:'',category:'',page:1,cursor:''};
const list=async(slug,o,newer)=>{
 const q=boardPageSnapshotQuery(slug,0,false,0,o),f=await loadPageFrame(db,0,false,false,slug,0,newer?[stmt(q)]:[]),b=f.board;assert.ok(b);
 if(newer)return f.extra[0].results.map(({sort_created,gallery_enabled,gallery_preview_json,...x})=>({...x,...(gallery_enabled?{gallery_preview_json}:{})}));
 const scope=boardListScope(b.id,false,0),live=b.legacy_live===1,bodyAllowed=b.read_level===0&&(b.read_cost===0||f.settings.points_enabled!=='1');
 if(o.category){scope.where.push('p.category=?');scope.args.push(o.category)}
 if(o.q){const m=boardSearchClause(o.mode,bodyAllowed),pat='%'+escapeLike(o.q)+'%';scope.where.push(m.sql);scope.args.push(...Array(m.patterns).fill(pat))}
 const query='SELECT '+boardListFields+' FROM '+(o.order==='latest'?'posts p':'candidates k JOIN posts p ON p.id=k.id')+' JOIN users u ON u.id=p.author_id WHERE '+scope.where.join(' AND ');
 const cursor=parseBoardCursor(o.cursor,live),take=b.page_size+1,p=intRange(o.page,1,o.order==='latest'?(cursor?1000000:500):Math.ceil(DISCOVERY_WINDOW/b.page_size),1);
 const fetchPage=async(s,order,params,limit,offset)=>{const z=s+' ORDER BY '+order+' LIMIT ?'+(offset===undefined?'':' OFFSET ?');return plain((await db.batch([db.prepare(bodyAllowed&&publicGalleryEnabled(b,f.settings.points_enabled==='1')?galleryPageQuery(z,order):z).bind(...params,limit,...(offset===undefined?[]:[offset]))]))[0].results)};
 if(o.order!=='latest')return fetchPage(boardCandidatesSql+query,'p.pinned DESC,'+rankedOrderSql(o.order),[b.id,...scope.args],take,(p-1)*b.page_size);
 if(!cursor)return fetchPage(query,'p.pinned DESC,'+(live?'p.created_at DESC,':'')+'p.id DESC',scope.args,take,(p-1)*b.page_size);
 const dir=cursor.previous?'ASC':'DESC',comp=cursor.previous?'>':'<',order=(live?'p.created_at '+dir+',':'')+'p.id '+dir;
 const seek=(pinned,id,count)=>fetchPage(query+' AND p.pinned=?'+(id===null?'':live?' AND (p.created_at,p.id)'+comp+'(?,?)':' AND p.id'+comp+'?'),order,[...scope.args,pinned,...(id===null?[]:live?[cursor.createdAt,id]:[id])],count);
 const out=await seek(cursor.pinned,cursor.id,take),other=cursor.previous?(cursor.pinned===0?1:null):(cursor.pinned===1?0:null);
 if(other!==null&&out.length<take)out.push(...await seek(other,null,take-out.length));
 return out;
};
const runs=[['detail',detail],...[
 [remote?'patch':'free','numbered',{page:remote?2:500}],
 ['free','filtered',{q:remote?'patch':'needle',category:remote?'':'QA',mode:'all',page:2}],
 ['free','ranked',{order:'popular',page:2}],
 ['photo','gallery',{page:remote?2:500}],
 [remote?'patch':'free','cross-pinned',{cursor:remote?'n.1.9999999999.9999999':'n.1.1000'}]
].map(([slug,label,opts])=>[label,n=>list(slug,{...base,...opts},n)])];
// Experiment: preserve the bounded primary-key range, resolve the requested
// board slug once before joining unrelated authors/board policy rows.
const search=async newer=>{
 const q=searchQuery(actor,remote?'patch':'needle','all',null,'free');
 const s=newer?q.sql.replace(' AND b.slug=?',' AND p.board_id=(SELECT id FROM boards WHERE slug=?)'):q.sql;
 return plain((await db.batch([db.prepare(s).bind(...q.args)]))[0].results);
};
if(experiments)runs.push(['scoped-search-experiment',search]);
for(const comments of [false,true])runs.push([comments?'recent-comments':'recent-posts',async newer=>plain((await db.batch([db.prepare(latestActivitySql(comments,newer)).bind(Number.MAX_SAFE_INTEGER,0,0)]))[0].results)]);
const median=a=>+a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)].toFixed(4);
try{
 if(process.argv.includes('--render-only')){
  const [posts,,files,media,sources]=await detail(true),post=posts[0];
  const times=[],render=()=>sources[0]?renderArchivePresentation(post,media,sources[0]):renderBody(post);
  const expected=await render();
  for(let i=0;i<101;i++){const start=performance.now();const result=await render();times.push(performance.now()-start);assert.equal(result,expected)}
  console.log(JSON.stringify({name:'body-render',remote,htmlBytes:Buffer.byteLength(expected),fileCount:files.length,mediaCount:media.length,samples:101,nodeCpuMedian:median(times),nodeCpuP95:+times.sort((a,b)=>a-b)[95].toFixed(4)}));
 }else{
 for(const [name,fn] of runs){
  const samples=[[],[]];let equal=true;
  for(let i=0;i<(remote?1:11);i++){
   const values=[];
   for(const n of i%2?[1,0]:[0,1]){
    calls=queries=reads=writes=dbms=0;
    const start=performance.now();values[n]=await fn(!!n);
    samples[n].push({elapsed:performance.now()-start,calls,queries,reads,writes,dbms});
   }
   assert.deepEqual(values[0],values[1],name+' results differ');
  }
  const summarize=a=>({calls:a[0].calls,statements:a[0].queries,...(remote?{rows_read:a[0].reads,rows_written:a[0].writes,sql_ms:+a[0].dbms.toFixed(4)}:{sqlite_ms:median(a.map(x=>x.elapsed))})});
  console.log(JSON.stringify({name,remote,equal,before:summarize(samples[0]),after:summarize(samples[1])}));
 }
 if(sql){
  for(const [name,q] of [['filtered',boardPageSnapshotQuery('free',0,false,0,{...base,page:500,category:'QA'})],['search',searchQuery(actor,'needle','all',null,'free')]]){
   console.log(JSON.stringify({plan:name,steps:sql.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(x=>x.detail).filter(x=>/SEARCH p\b|SCAN p\b|posts_.*idx|TEMP B-TREE FOR ORDER BY/.test(x))}));
  }
 }
 }
}finally{sql?.close()}
