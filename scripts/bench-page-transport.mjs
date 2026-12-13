// Read-only remote SQL metadata or isolated synthetic SQLite comparison.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadPageFrame,loadSearchFrame} from '../src/page-data.ts';
import {loadHomeContent,loadHomeSnapshot} from '../src/home-page-data.ts';
import {homeConfig} from '../src/discovery.ts';
import {boardListScope,boardListFields,initialBoardListQuery} from '../src/board-list.ts';
import {galleryPageQuery,publicGalleryEnabled} from '../src/thumbnails.ts';
import {searchQuery,searchStart} from '../src/search.ts';
const remote=process.argv.includes('--remote'),actor={uid:0,admin:false,level:0},ts=Math.floor(Date.now()/1000);
let sql,calls=0,queries=0,reads=0,writes=0,dbms=0;
if(!remote){
 sql=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@invalid.test','Fixture','fixture','admin',10); INSERT INTO boards(id,slug,group_id,name,skin,gallery_preview,download_level) VALUES(3,'photo',1,'Photos','gallery',1,0); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000) INSERT INTO posts(id,board_id,author_id,title,body,pinned,secret,created_at) SELECT i,CASE WHEN i%3=0 THEN 3 ELSE 2 END,1,'patch fixture '||i,'body',i%97=0,i%17=0,20000-i FROM n;");
}
function bound(s){
 assert.match(s.query,/^(SELECT|WITH)\b/i);
 assert.ok(!/;/.test(s.query));
 let i=0;
 const query=s.query.replace(/\?/g,()=>{const v=s.args[i++];assert.ok(typeof v==='string'||Number.isSafeInteger(v));return typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'";});
 assert.equal(i,s.args.length);return query;
}
const db={prepare(query){return {query,args:[],bind(...args){return {query,args}}}},async batch(stmts){
 calls++;queries+=stmts.length;
 if(!remote)return stmts.map(s=>({results:sql.prepare(s.query).all(...s.args)}));
 const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','cloudboard-db','--config','wrangler.preview.jsonc','--remote','--command',stmts.map(bound).join(';\n'),'--json'],{encoding:'utf8',maxBuffer:16*1024*1024,windowsHide:true});
 assert.equal(r.status,0,'remote read-only query failed');
 const out=JSON.parse(r.stdout);assert.equal(out.length,stmts.length);
 for(const x of out){assert.ok(x.success&&x.meta.rows_written===0&&x.meta.changed_db===false);reads+=x.meta.rows_read??0;writes+=x.meta.rows_written;dbms+=x.meta.timings?.sql_duration_ms??x.meta.duration??0}
 return out;
}};
const statement=q=>db.prepare(q.sql).bind(...q.args);
const list=async(slug,newer)=>{
 const q=initialBoardListQuery(slug,0,false,0),f=await loadPageFrame(db,0,false,false,slug,0,newer?[statement(q)]:[]);
 const b=f.board;assert.ok(b);
 if(newer)return f.extra[0].results.map(({sort_created,gallery_enabled,gallery_preview_json,...row})=>({...row,...(gallery_enabled?{gallery_preview_json}:{})}));
 const scope=boardListScope(b.id,false,0),order=b.legacy_live?'p.pinned DESC,p.created_at DESC,p.id DESC':'p.pinned DESC,p.id DESC';
 const old='SELECT '+boardListFields+' FROM posts p JOIN users u ON u.id=p.author_id WHERE '+scope.where.join(' AND ')+' ORDER BY '+order+' LIMIT ? OFFSET ?';
 return (await db.batch([db.prepare(publicGalleryEnabled(b,f.settings.points_enabled==='1')?galleryPageQuery(old,order):old).bind(...scope.args,b.page_size+1,0)]))[0].results.map(row=>({...row}));
};
const home=async newer=>{
 if(newer){const {frame,...content}=await loadHomeSnapshot(db,0,false,0,ts);return content}
 const f=await loadPageFrame(db,0,false);
 return loadHomeContent(db,homeConfig(f.settings),0,ts,f.settings.site_content_enabled==='1',f.boards.map(b=>b.id));
};
const search=async newer=>{
 const f=await loadSearchFrame(db,0,false,0,true,newer?[statement(searchQuery(actor,'patch','all',null))]:[]);
 return newer?f.extra[0].results:(await db.batch([statement(searchQuery(actor,'patch','all',searchStart(f.maxId))) ]))[0].results;
};
const runs=[['home',home],...['free','photo',...(remote?['patch']:[])].map(slug=>[slug,n=>list(slug,n)]),['search',search]];
const median=a=>+a.sort((x,y)=>x-y)[Math.floor(a.length/2)].toFixed(4);
try{
 for(const [name,fn] of runs){
  const results=[[],[]];let equal=true;
  for(let i=0;i<(remote?1:21);i++){
   const values=[];
   for(const n of i%2?[1,0]:[0,1]){
    calls=queries=reads=writes=dbms=0;
    const start=performance.now();values[n]=await fn(!!n);
    results[n].push({elapsed:performance.now()-start,calls,queries,reads,writes,dbms});
   }
   try{assert.deepEqual(values[0],values[1])}catch{equal=false;if(!remote)throw new Error(name+' local results differ')}
  }
  const summarize=a=>({calls:a[0].calls,statements:a[0].queries,...(remote?{rows_read:a[0].reads,rows_written:a[0].writes,sql_ms:+a[0].dbms.toFixed(4)}:{sqlite_ms:median(a.map(x=>x.elapsed))})});
  console.log(JSON.stringify({name,remote,equal,before:summarize(results[0]),after:summarize(results[1])}));
 }
 if(sql)for(const slug of ['free','photo']){const q=initialBoardListQuery(slug,0,false,0);console.log(JSON.stringify({plan:slug,posts:sql.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).filter(x=>/posts|SEARCH p\b|TEMP B-TREE FOR ORDER BY/.test(x.detail)).map(x=>x.detail)}))}
}finally{sql?.close()}
