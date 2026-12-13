// dev.190 search baseline vs candidate; SELECT-only remote checks, no row output.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {searchQuery,SEARCH_SPAN,SEARCH_TAKE,searchWindow} from '../src/search.ts';
import {accessGate} from '../src/access-points.ts';
import {groupGate} from '../src/group-access.ts';
import {publishedArchivePostGate} from '../src/legacy-archive.ts';
import {escapeLike} from '../src/security.ts';

// Freeze the dev.190 query shape, not a previous pre-batching implementation.
function baseline(actor,query,mode,before,board='',filters={}){
 const w=before===null?null:searchWindow(before),pattern='%'+escapeLike(query)+'%';
 const archive=publishedArchivePostGate('p','b','max(1,actor.lvl)');
 const gate="((actor.admin=1 OR b.read_level<=actor.lvl) AND "+accessGate('read')+") OR "+archive;
 const body="CASE WHEN "+gate+" THEN p.body LIKE ? ESCAPE '\\' ELSE 0 END";
 const title="p.title LIKE ? ESCAPE '\\'",author="CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END";
 const match=mode==='author'?author+" LIKE ? ESCAPE '\\'":mode==='title'?title:mode==='body'?body:"("+title+" OR "+body+")";
 const bounds=w?"":", search_max AS MATERIALIZED (SELECT COALESCE(MAX(id),0) AS n FROM posts), search_bounds AS MATERIALIZED (SELECT CASE WHEN n BETWEEN 1 AND "+Number.MAX_SAFE_INTEGER+" THEN MIN("+Number.MAX_SAFE_INTEGER+",((n-1)/"+SEARCH_SPAN+"+1)*"+SEARCH_SPAN+"+1) ELSE 1 END AS upper_id FROM search_max)";
 const range=w?"p.id>=? AND p.id<?":"p.id>=MAX(1,(SELECT upper_id FROM search_bounds)-"+SEARCH_SPAN+") AND p.id<(SELECT upper_id FROM search_bounds)";
 const visible="(((actor.admin=1 OR b.search_enabled=1) AND (actor.admin=1 OR (b.enabled=1 AND b.list_level<=actor.lvl AND (p.secret=0 OR p.author_id=actor.uid))) AND "+groupGate()+") OR "+archive+")";
 const sql="WITH actor AS (SELECT CAST(? AS INTEGER) uid,CAST(? AS INTEGER) admin,CAST(? AS INTEGER) lvl)"+bounds+" SELECT p.id,p.title,b.slug,b.name AS board_name,p.created_at,p.author_id,"+author+" AS display_name,u.profile_public*u.active AS profile_public,COALESCE((SELECT kind FROM public_author_photos f WHERE f.user_id=u.id),0) AS photo_kind,p.secret,CASE WHEN "+gate+" THEN 1 ELSE 0 END AS readable FROM posts p NOT INDEXED JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=p.author_id CROSS JOIN actor WHERE "+range+" AND p.deleted=0 AND "+visible+(board?" AND b.slug=?":"")+(filters.category?" AND p.category=?":"")+(filters.since?" AND p.created_at>=?":"")+" AND "+match+" ORDER BY p.id DESC LIMIT "+(SEARCH_TAKE+1);
 const args=[actor.uid,actor.admin?1:0,actor.level,...(w?[w.low,w.before]:[]),...(board?[board]:[]),...(filters.category?[filters.category]:[]),...(filters.since?[filters.since]:[]),...(mode==='all'?[pattern,pattern]:[pattern])];
 return {sql,args,archive,gate,body,visible};
}
function variant(name,...args){
 const q=baseline(...args),actor=args[0];
 if(name==='baseline')return q;
 if(name==='current')return searchQuery(...args);
 if(name==='specialized'||name==='specialized-ordered'){
  const normalRead='(b.read_level<=actor.lvl AND '+accessGate('read','actor.uid','0')+')';
  const normalVisible='(b.search_enabled=1 AND b.list_level<=actor.lvl AND (p.secret=0 OR p.author_id=actor.uid) AND '+groupGate('b.group_id','actor.uid','0')+')';
  const body=actor.admin?"p.body LIKE ? ESCAPE '\\'":"CASE WHEN ("+normalRead+" OR "+q.archive+") THEN p.body LIKE ? ESCAPE '\\' ELSE 0 END";
  // For a non-admin, a disabled board row can survive WHERE only through the
  // full archive gate. Projection therefore need not evaluate it a third time.
  const readable=actor.admin?'1':'CASE WHEN b.enabled=0 OR '+normalRead+' THEN 1 ELSE 0 END';
  const visible=actor.admin?'1':'(CASE WHEN b.enabled=1 THEN '+normalVisible+' ELSE '+q.archive+' END)';
  q.sql=q.sql.replace('CASE WHEN '+q.gate+' THEN 1 ELSE 0 END',readable).replace(q.visible,visible).replace(q.body,body);
 }
 if(name==='ordered'||name==='specialized-ordered')q.sql=q.sql.replace('FROM posts p NOT INDEXED JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=p.author_id CROSS JOIN actor','FROM posts p NOT INDEXED CROSS JOIN boards b ON b.id=p.board_id CROSS JOIN actor CROSS JOIN users u ON u.id=p.author_id');
 return q;
}
const remote=process.argv.includes('--remote'),experiments=process.argv.includes('--experiments');
const variants=experiments?['baseline','ordered','specialized','specialized-ordered']:['baseline','current'];
const guest={uid:0,admin:false,level:0},member={uid:2,admin:false,level:2},admin={uid:1,admin:true,level:10};
const cases=remote?[
 ['all',guest,'patch','all',null],['title',guest,'patch','title',null],['body',guest,'patch','body',501],['empty',guest,'fixture-no-match-191','all',null],['scoped',guest,'patch','all',null,'free'],['author',guest,'patch','author',null]
]:[
 ['all-common',guest,'patch','all',null],['all-rare',guest,'needle','all',null],['title-rare',guest,'needle','title',null],['body-rare',guest,'needle','body',null],['author',guest,'Reader','author',null],['empty',guest,'no-match','all',null],['member-body',member,'needle','body',null],['admin-body',admin,'needle','body',null],['scoped',member,'needle','all',99501,'free',{category:'QA',since:1}],['member-title',member,'patch','title',99501],['admin-all',admin,'patch','all',null]
];
let db;
if(!remote){
 db=new DatabaseSync(':memory:');
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("BEGIN; INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture-admin','admin@invalid.test','Admin','fixture','admin',10),(2,'fixture-reader','reader@invalid.test','Reader','fixture','member',2),(3,'fixture-author','author@invalid.test','Author','fixture','member',2); INSERT INTO board_groups(id,name,members_only) VALUES(2,'Private',1); INSERT INTO boards(id,slug,group_id,name,list_level,read_level) VALUES(3,'private',2,'Private',0,0),(4,'restricted',1,'Restricted',0,3),(5,'paid',1,'Paid',0,0),(6,'disabled',1,'Disabled',0,0),(7,'nosearch',1,'No search',0,0); UPDATE boards SET read_cost=5 WHERE id=5; UPDATE boards SET enabled=0 WHERE id=6; UPDATE boards SET search_enabled=0 WHERE id=7; INSERT INTO group_members(group_id,user_id) VALUES(2,2); UPDATE settings SET value='1' WHERE key='points_enabled'; WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body,category,pinned,secret,created_at) SELECT i,2+i%6,CASE WHEN i%6 IN (1,2,4) OR i%997=0 THEN 1 ELSE 2+i%2 END,CASE WHEN i%29=0 THEN 'needle '||i ELSE 'patch fixture '||i END,printf('%.*c',1024,'x')||CASE WHEN i%31=0 THEN ' needle body' ELSE '' END,'QA',i%997=0,i%17=0,100000-i FROM n; UPDATE posts SET deleted=1 WHERE id%113=0; COMMIT");
}
const med=a=>+a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)].toFixed(4);
function literal(q){let i=0;assert.match(q.sql,/^WITH\b/i);assert.ok(!q.sql.includes(';'));const sql=q.sql.replace(/\?/g,()=>{const v=q.args[i++];assert.ok(typeof v==='string'||Number.isSafeInteger(v));return typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'"});assert.equal(i,q.args.length);return sql}
function remoteBatch(qs){
 const chunks=[];let chunk=[],length=0;
 for(const q of qs){const s=literal(q);if(chunk.length&&length+s.length>16000){chunks.push(chunk);chunk=[];length=0}chunk.push(s);length+=s.length+2}
 if(chunk.length)chunks.push(chunk);
 const rows=chunks.flatMap(part=>{
  const result=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','cloudboard-db','--config','wrangler.preview.jsonc','--remote','--command',part.join(';\n'),'--json'],{encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
  assert.equal(result.status,0,'remote read failed '+(result.error?.code??''));return JSON.parse(result.stdout);
 });assert.equal(rows.length,qs.length);
 for(const x of rows)assert.ok(x.success&&x.meta.rows_written===0&&x.meta.changed_db===false);
 return rows;
}
try{
 if(remote){
  const samples=cases.map(()=>variants.map(()=>[]));
  for(let round=0;round<3;round++){
   const order=variants.map((_,j)=>(round+j)%variants.length);
   const qs=cases.flatMap(([, ...args])=>order.map(k=>variant(variants[k],...args)));
   const result=remoteBatch(qs);
   for(let i=0;i<cases.length;i++){
    const r=result.slice(i*variants.length,(i+1)*variants.length);
    for(let j=1;j<r.length;j++)assert.ok(isDeepStrictEqual(r[j].results,r[0].results),cases[i][0]+' remote mismatch');
    for(let j=0;j<r.length;j++){const m=r[j].meta;samples[i][order[j]].push({rows:m.rows_read,sql:m.timings?.sql_duration_ms??m.duration,colo:m.served_by_colo})}
   }
  }
  for(let i=0;i<cases.length;i++)console.log(JSON.stringify({name:cases[i][0],remote:true,results:Object.fromEntries(variants.map((v,j)=>[v,{rows_read:samples[i][j].map(x=>x.rows),sql_ms:samples[i][j].map(x=>x.sql),median:med(samples[i][j].map(x=>x.sql)),colo:[...new Set(samples[i][j].map(x=>x.colo))]}]))}));
 }else{
 for(const [name,...args] of cases){
  const qs=variants.map(v=>variant(v,...args)),samples=qs.map(()=>[]);
  if(db){
   const expected=db.prepare(qs[0].sql).all(...qs[0].args);
   for(let i=0;i<31;i++)for(const k of qs.map((_,j)=>(i+j)%qs.length)){
    const q=qs[k],start=performance.now(),actual=db.prepare(q.sql).all(...q.args),elapsed=performance.now()-start;
    assert.deepEqual(actual,expected,name+' '+variants[k]);samples[k].push(elapsed);
   }
   console.log(JSON.stringify({name,rows:expected.length,sqlite_ms:Object.fromEntries(variants.map((v,i)=>[v,med(samples[i])])),plans:Object.fromEntries(variants.map((v,i)=>[v,db.prepare('EXPLAIN QUERY PLAN '+qs[i].sql).all(...qs[i].args).map(x=>x.detail).filter(x=>/SEARCH p USING INTEGER PRIMARY KEY \(rowid>\? AND rowid<\?\)|SCAN p\b|TEMP B-TREE/.test(x))]))}));
  }
 }
 }
}finally{db?.close()}
