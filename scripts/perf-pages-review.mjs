// Read-only HTTP rehearsal against an in-memory restored database. No network.
// Compare actual SQL statement/transport counts and local CPU timings.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {parseFragment} from 'parse5';
const root=process.env.CB_PERF_ROOT||'',phase=process.argv[2];
assert.match(root,/CloudBoard-perf-v43-[a-f0-9]{32}$/);
assert.ok(['before','after'].includes(phase));
const {db}=restoreTrustedDump(join(root,'review.sql'));
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {build}=wr('esbuild');
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
let trips=0,queries=0,sqlMs=0;
const run=(s)=>{queries++;const start=performance.now();try{return db.prepare(s.sql).all(...s.args)}finally{sqlMs+=performance.now()-start}};
function prepared(sql,args=[]){const self={sql,args,bind(...a){return prepared(sql,a)},async all(){trips++;return {results:run(self),success:true}},async first(){trips++;return run(self)[0]??null},async run(){trips++;const results=run(self);return {results,meta:{changes:0},success:true}}};return self}
const DB={prepare:prepared,async batch(stmts){trips++;return stmts.map(s=>({results:run(s),success:true,meta:{changes:0}}))}};
const hash=s=>createHash('sha256').update(s).digest('hex');
const session=(id)=>{const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(hash(token),id);return 'cb_session='+token+'; cb_csrf='+'a'.repeat(64)};
try{
 if(phase==='after')db.exec(readFileSync(new URL('../migrations/0046_board_chronological_index.sql',import.meta.url),'utf8'));
 verifyDatabase(db);
 // Prevent side-effect counters in this local copy. Retain all access policy.
 db.exec("UPDATE settings SET value='0' WHERE key IN('post_views_enabled','visit_stats_enabled','download_counts_enabled')");
 const admin=session(1),member=session(419),guest='cb_csrf='+'a'.repeat(64);
 const post=db.prepare("SELECT p.id,b.slug FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.author_id=419 AND p.deleted=0 AND p.secret=0 AND b.slug='patch' ORDER BY p.id LIMIT 1").get();
 assert.ok(post);const url='/board/'+post.slug+'/post/'+post.id;
 const cases=[['home','/',guest,200],['login','/login',guest,200],['patch','/board/patch',guest,200],['photo','/board/photo',guest,200],['search','/search?q=patch',guest,200],['detail',url,guest,200],['member-detail',url,member,200],['edit',url+'/edit',member,200],['account','/account',member,200],['admin','/admin',admin,200],['members','/admin/users',admin,200],['admin-boards','/admin/boards',admin,200],['guest-admin','/admin',guest,403],['guest-edit',url+'/edit',guest,403],['guest-membership','/board/membership',guest,403]];
 const out=[];
 for(const [name,path,cookie,status] of cases){
  const times=[];let t=0,q=0,s=0;
  for(let i=0;i<7;i++){
   trips=queries=sqlMs=0;const start=performance.now(),response=await worker.fetch(new Request('https://fixture.invalid'+path,{headers:{Cookie:cookie}}),{DB,EDITOR_PRIVATE:'1',EDITOR_GPL:'1'},{waitUntil(){}});
   const html=await response.text();assert.equal(response.status,status,name);assert.ok(html.length>10,name);
   if(i){times.push(performance.now()-start);t+=trips;q+=queries;s+=sqlMs}
  }
  times.sort((a,b)=>a-b);out.push({name,trips:t/6,queries:q/6,medianMs:Number(((times[2]+times[3])/2).toFixed(3)),sqlMs:Number((s/6).toFixed(3))});
 }
 let auditChecks=0;
 if(phase==='after'){
  async function get(path,cookie,status){
   const r=await worker.fetch(new Request('https://fixture.invalid'+path,{headers:{Cookie:cookie}}),{DB,EDITOR_PRIVATE:'1',EDITOR_GPL:'1'},{waitUntil(){}});
   assert.equal(r.status,status,path);auditChecks++;return r.text();
  }
  function anchors(html){
   const links=[];
   function walk(n){
    if(n.tagName==='a'){
     const href=n.attrs?.find(a=>a.name==='href')?.value;
     const label=n.childNodes?.map(x=>x.value||'').join('')||'';
     if(href)links.push({href,label});
    }
    for(const c of n.childNodes||[])walk(c);
   }
   walk(parseFragment(html));return links;
  }
  async function pagination(slug,cookie,uid,adminFlag){
   const expected=db.prepare("SELECT p.id FROM posts p JOIN boards b ON b.id=p.board_id WHERE b.slug=? AND p.deleted=0 AND (?=1 OR p.secret=0 OR p.author_id=?) ORDER BY p.pinned DESC,p.created_at DESC,p.id DESC").all(slug,adminFlag,uid).map(x=>x.id);
   const prefix='/board/'+slug+'/post/';
   const ids=links=>links.filter(x=>x.href.startsWith(prefix)&&/^\d+$/.test(x.href.slice(prefix.length))).map(x=>Number(x.href.slice(prefix.length)));
   const pages=[];let next='/board/'+slug,previous='';
   while(next){
    assert.ok(pages.length<500,'Pagination loop');
    const links=anchors(await get(next,cookie,200));
    const rows=ids(links);
    pages.push({path:next,rows});
    previous=links.find(x=>x.label==='이전')?.href||'';
    next=links.find(x=>x.label==='다음')?.href||'';
   }
   assert.deepEqual(pages.flatMap(x=>x.rows),expected,'Chronological traversal '+slug);
   for(let i=pages.length-2;i>=0;i--){
    assert.ok(previous,'Missing previous page');
    const links=anchors(await get(previous,cookie,200));
    assert.deepEqual(ids(links),pages[i].rows,'Reverse chronological traversal');
    previous=links.find(x=>x.label==='이전')?.href||'';
   }
   assert.equal(previous,'');auditChecks++;
  }
  await pagination('patch',guest,0,0);await pagination('patch',member,419,0);
  await pagination('photo',guest,0,0);await pagination('membership',member,419,0);
  await get('/board/patch?cursor=bad',guest,400);
  await get('/board/patch?cursor=n.0.9999999999999999.1',guest,400);
  const allOriginals=db.prepare("SELECT p.id,p.secret,p.author_id,b.slug,b.read_level FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_complete_records r ON r.kind='post' AND r.target_id=p.id WHERE p.deleted=0 ORDER BY p.id").all();
  for(const p of allOriginals){
   const path='/board/'+p.slug+'/post/'+p.id;
   await get(path,guest,p.read_level>0?403:p.secret?404:200);
   const owned=p.author_id===419;
   if(p.secret&&!owned)await get(path,member,404);
   else {
    const html=await get(path,member,200);
    if(owned){
     const edit=await get(path+'/edit',member,200);
     for(const m of html.matchAll(/<img src="(\/(?:media|archive-image)\/\d+\/\d+)"/g))assert.ok(edit.includes(m[1]),'Missing edit image '+p.id);
     auditChecks++;
    }
   }
   await get(path,admin,200);
  }
  for(const path of ['/register','/faq','/content','/polls','/latest-comments','/robots.txt']){
   const r=await worker.fetch(new Request('https://fixture.invalid'+path,{headers:{Cookie:guest}}),{DB},{waitUntil(){}});
   assert.ok([200,403,404].includes(r.status),path);await r.arrayBuffer();auditChecks++;
  }
  for(const path of ['/admin/settings','/admin/storage','/admin/stats','/admin/permissions','/admin/legacy-archive','/admin/social','/admin/backup','/admin/moderation','/admin/posts','/admin/points','/admin/boards','/admin/users']){
   await get(path,guest,403);await get(path,admin,200);
  }
 }
 // Query-plan and CPU comparison on an enlarged synthetic board; in memory only.
 const b=db.prepare("SELECT id FROM boards WHERE slug='patch'").get().id;
 db.exec('BEGIN');
 const insert=db.prepare("INSERT INTO posts(board_id,author_id,title,body,created_at) VALUES(?,419,'fixture','fixture',?)");
 for(let i=0;i<20000;i++)insert.run(b,1700000000+(i%5000));
 // Measure a non-notice page as well: a large pinned group can otherwise
 // mask the cost of sorting every ordinary post.
 const sql="SELECT id,created_at,pinned FROM posts WHERE board_id=? AND deleted=0 AND pinned=0 ORDER BY created_at DESC,id DESC LIMIT 31";
 const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all(b).map(r=>r.detail);
 const stmt=db.prepare(sql);stmt.all(b);const samples=[];
 for(let i=0;i<20;i++){const start=performance.now();stmt.all(b);samples.push(performance.now()-start)}
 samples.sort((a,b)=>a-b);db.exec('ROLLBACK');
 const report={phase,cases:out,auditChecks,largeBoard:{rows:20000,medianMs:Number(((samples[9]+samples[10])/2).toFixed(3)),plan}};
 writeFileSync(join(root,phase+'.json'),JSON.stringify(report));console.log(JSON.stringify(report));
}finally{db.close()}
