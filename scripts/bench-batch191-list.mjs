// Reproducible local-only comparison with the exact dev.190 implementation.
// node scripts/bench-batch191-list.mjs [--experiments]
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';
import assert from 'node:assert/strict';
import {boardPageSnapshotQuery,initialBoardListQuery} from '../src/board-list.ts';

const root=fileURLToPath(new URL('../',import.meta.url));
const source=execFileSync('git',['show','4891996:src/board-list.ts'],{cwd:root,encoding:'utf8'}).replace(/from '(\.\/[^']+)'/g,(_,path)=>`from '${new URL(path,new URL('../src/',import.meta.url)).href}'`);
const prior=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const db=new DatabaseSync(':memory:');
const defaults={order:'latest',mode:'all',q:'',category:'',page:1,cursor:''};
const actors=[[0,false,0],[2,false,2],[10,true,1]];
const samples=11;
const experiments=process.argv.includes('--experiments')||process.argv.includes('--category-experiments');
const categoryExperiments=process.argv.includes('--category-experiments');
let comparisons=0;
const all=q=>q?db.prepare(q.sql).all(...q.args):null;
const median=xs=>+xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)].toFixed(4);
function variants(q,o){
 const result=[];
 if(o.q&&o.mode==='body'&&o.order==='latest')result.push(['body-gate',{...q,sql:q.sql.replace(/WHERE legacy_live=[01]\)/g,m=>m.slice(0,-1)+' AND body_allowed=1)')}]);
 if(o.order!=='latest'){
  const fields='id,board_id,deleted,pinned,author_id,secret,category,good_count,comment_count,view_count'+(o.q&&o.mode!=='body'?',title':'')+(o.q&&o.mode!=='title'?',body':'');
  for(const hint of ['MATERIALIZED','NOT MATERIALIZED'])result.push(['ranked-'+hint.toLowerCase().replace(' ','-'),{...q,sql:q.sql.replace('candidates AS MATERIALIZED (SELECT id FROM posts INDEXED BY','candidates AS '+hint+' (SELECT '+fields+' FROM posts INDEXED BY').replace('candidates k CROSS JOIN posts p ON p.id=k.id','candidates p')}]);
 }
 if(o.order==='latest'&&o.category){
  for(const index of ['posts_board_chrono_idx','posts_board_category_idx'])result.push([index,{...q,sql:q.sql.replace(/FROM posts p CROSS JOIN users u ON u.id=p.author_id WHERE p.board_id=\(SELECT id FROM target WHERE legacy_live=1\)/g,m=>m.replace('FROM posts p CROSS','FROM posts p INDEXED BY '+index+' CROSS'))}]);
  const literal="'"+o.category.replaceAll("'","''")+"'";
  // This controlled fixture-only rewrite models a bound parameter and a
  // capped covering index probe. Never interpolate request values in app SQL.
  for(const cap of [0,2048]){
   const offset=o.cursor?'0':`MIN(${cap},COALESCE((SELECT page_size*${Math.max(0,Math.min(500,Number(o.page))-1)} FROM target),0))`;
   const guard=` AND EXISTS(SELECT 1 FROM posts INDEXED BY posts_board_category_idx WHERE board_id=target.id AND deleted=0 AND category=${literal} LIMIT 1 OFFSET ${offset})`;
   result.push(['category-probe-'+cap,{...q,sql:q.sql.replaceAll('SELECT id FROM target WHERE legacy_live=1)','SELECT id FROM target WHERE legacy_live=1'+guard+')')}]);
  }
 }
 return result.filter(([,candidate])=>candidate.sql!==q.sql);
}
function compare(label,actor,o,initial=false,measure=true,slug='free'){
 const options={...defaults,...o};
 const args=[slug,...actor];
 const before=initial?prior.initialBoardListQuery(...args):prior.boardPageSnapshotQuery(...args,options);
 const after=initial?initialBoardListQuery(...args):boardPageSnapshotQuery(...args,options);
 if(categoryExperiments&&(!label.startsWith('legacy-')||!options.category))return;
 const expected=all(before);assert.deepEqual(all(after),expected,label);
 comparisons++;
 if(!measure||!before)return;
 const qs=[['before',before],['after',after],...(experiments&&!initial?variants(before,options):[])];
 for(const [name,q] of qs)assert.deepEqual(all(q),expected,label+' '+name);
 const stmts=qs.map(([,q])=>db.prepare(q.sql)),times=qs.map(()=>[]);
 for(let i=0;i<samples;i++)for(let k=0;k<qs.length;k++){
  const j=i%2?k:qs.length-1-k,start=performance.now();stmts[j].all(...qs[j][1].args);times[j].push(performance.now()-start);
 }
 const ms=Object.fromEntries(qs.map(([name],i)=>[name,median(times[i])]));
 const plans=Object.fromEntries(qs.map(([name,q])=>[name,db.prepare('EXPLAIN QUERY PLAN '+q.sql).all(...q.args).map(x=>x.detail).filter(x=>/SEARCH p\b|SCAN p\b|posts_.*idx|TEMP B-TREE FOR ORDER BY|CO-ROUTINE candidates/.test(x))]));
 console.log(JSON.stringify({label,rows:expected.length,ms,plans}));
}
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@invalid.test','Fixture','!fixture','admin',10),(2,'member','member@invalid.test','Member','!fixture','member',2),(3,'inactive','inactive@invalid.test','Inactive','!fixture','member',2);UPDATE boards SET page_size=50 WHERE id=2; BEGIN; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<120000) INSERT INTO posts(id,board_id,author_id,title,body,category,pinned,secret,created_at,good_count,comment_count,view_count) SELECT i*2,2,CASE WHEN i%509=0 THEN 1 WHEN i%5=0 THEN 2 WHEN i%17=0 THEN 3 ELSE 1 END,CASE WHEN i%127=0 THEN 'Needle %_ title ' ELSE 'Title ' END||i,CASE WHEN i%301=0 THEN 'Rare body %_ ' ELSE 'ordinary body ' END||printf('%0512d',i),CASE WHEN i%101=0 THEN 'rare' WHEN i%2=0 THEN 'even' ELSE 'odd' END,i%509=0,i%41=0,1700000000+(i*7919)%210000,i%101,i%71,i%503 FROM n; COMMIT; UPDATE posts SET deleted=1 WHERE id%194=0;UPDATE users SET active=0 WHERE id=3;UPDATE settings SET value='1' WHERE key='post_views_enabled'");
 db.exec("UPDATE boards SET guest_write=1 WHERE id=2;INSERT INTO posts(id,board_id,author_id,title,body,category,guest_name,guest_password_hash,created_at) VALUES(240002,2,-1,'Guest fixture','Guest body','rare','Guest fixture','pbkdf2-sha256$100000$'||printf('%097d',0),1700210001);UPDATE boards SET guest_write=0 WHERE id=2");
 console.log(JSON.stringify({fixturePosts:120000,bodyBytes:512,samples,baseline:'4891996',sqlite:db.prepare('SELECT sqlite_version() AS version').get().version}));
 const exercise=(live)=>{
  const prefix=live?'legacy':'normal';
  const cursor=live?'n.0.1700100000.120000':'n.0.120000';
  const cross=live?'n.1.1700000000.1':'n.1.1';
  const cases=[['initial',{},true],['numbered-deep',{page:500}],['category-deep',{page:500,category:'even'}],['category-mid',{page:50,category:'even'}],['category-first',{category:'even'}],['category-rare',{category:'rare'}],['category-rare-deep',{page:500,category:'rare'}],['category-missing',{category:'not-present'}],['body-rare',{mode:'body',q:'Rare body %_',page:3}],['title-rare',{mode:'title',q:'Needle %_',page:3}],['all-rare',{q:'Rare body %_',page:3}],['cursor',{cursor}],['cursor-category',{cursor,category:'even'}],['cursor-rare-category',{cursor,category:'rare'}],['cursor-missing-category',{cursor,category:'not-present'}],['cross-pinned',{cursor:cross}],['ranked-popular',{order:'popular',page:2}],['ranked-comments',{order:'comments',page:2}],['ranked-views',{order:'views',page:2}],['ranked-filter',{order:'popular',category:'even',page:2}],['ranked-body',{order:'comments',mode:'body',q:'Rare body %_'}],['ranked-all',{order:'popular',q:'Title'}]];
  for(const [label,o,initial] of cases)compare(prefix+'-'+label,actors[0],o,initial);
  for(const [level,admin,uid] of actors)for(const o of [{page:500},{category:'rare',page:1},{order:'popular',page:500},{order:'comments',category:'odd'},{order:'views',mode:'all',q:'%_'},{cursor:cross},{cursor:live?'p.0.1700210000.240001':'p.0.240001'},{cursor:live?'p.1.1700100000.120000':'p.1.120000'},{cursor,mode:'body',q:'Rare body %_'},{cursor:'invalid'},{cursor:live?'n.0.120000':'n.0.1700100000.120000'}])compare(prefix+'-parity',[level,admin,uid],o,false,false);
  // Body text must not influence results when only title visibility is allowed.
  db.exec('UPDATE boards SET read_level=3 WHERE id=2');
  for(const o of [{mode:'body',q:'Rare body %_'},{mode:'body',q:'Rare body %_',cursor:cross},{mode:'all',q:'Rare body %_'},{mode:'title',q:'Needle %_'}])compare(prefix+'-denied-'+o.mode+(o.cursor?'-cursor':''),actors[0],o);
  for(const actor of actors)for(const o of [{mode:'body',q:'Rare body %_'},{mode:'all',q:'Rare body %_'},{order:'comments'}])compare(prefix+'-level-gate',actor,o,false,false);
  db.exec("UPDATE boards SET read_level=0,read_cost=5 WHERE id=2;UPDATE settings SET value='1' WHERE key='points_enabled'");
  for(const actor of actors)for(const o of [{mode:'body',q:'Rare body %_'},{mode:'all',q:'Rare body %_'},{order:'popular'}])compare(prefix+'-point-gate',actor,o,false,false);
  db.exec("UPDATE boards SET read_cost=0 WHERE id=2;UPDATE settings SET value='0' WHERE key='points_enabled';UPDATE board_groups SET members_only=1 WHERE id=1;INSERT INTO group_members VALUES(1,2)");
  for(const actor of actors)for(const o of [{mode:'body',q:'Rare body %_'},{page:2},{order:'views'}])compare(prefix+'-group-gate',actor,o,false,false);
  db.exec('DELETE FROM group_members WHERE group_id=1;UPDATE board_groups SET members_only=0 WHERE id=1');
  db.exec('UPDATE boards SET enabled=0 WHERE id=2');
  for(const actor of actors)for(const o of [{mode:'body',q:'Rare body %_'},{page:2},{order:'comments'}])compare(prefix+'-disabled',actor,o,false,false);
  db.exec('UPDATE boards SET enabled=1 WHERE id=2');
  for(const actor of actors)compare(prefix+'-missing',actor,{mode:'body',q:'Rare body %_'},false,false,'missing');
  db.exec('UPDATE boards SET list_level=3 WHERE id=2');
  for(const actor of actors)for(const o of [{mode:'body',q:'Rare body %_'},{page:2,category:'even'},{order:'comments'}])compare(prefix+'-list-gate',actor,o,false,false);
  db.exec('UPDATE boards SET list_level=0 WHERE id=2');
  for(const size of [10,20,50]){
   db.prepare('UPDATE boards SET page_size=? WHERE id=2').run(size);
   for(const page of [1,2,26,150,500])for(const category of ['rare','not-present'])compare(prefix+'-page-size-'+size,actors[0],{page,category},false,false);
  }
  db.exec("UPDATE boards SET skin='gallery',gallery_preview=1,download_level=0 WHERE id=2");
  for(const actor of actors)for(const o of [{},{mode:'body',q:'Guest body'},{category:'rare'},{page:2,category:'rare'},{order:'popular'},{cursor:cross}])compare(prefix+'-gallery',actor,o,false,false);
  db.exec("UPDATE boards SET skin='list',gallery_preview=0,download_level=2 WHERE id=2");
 };
 db.exec("INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,image_mime) VALUES(240002,1,'files/fixture-public','fixture.webp',100,'image/webp');UPDATE attachments SET state='active' WHERE object_key='files/fixture-public'");
 exercise(false);
 // Simulated legacy release and an intentionally orphaned historical author.
 // Guards/FKs are changed in this disposable in-memory fixture only.
 db.exec("PRAGMA foreign_keys=OFF;DROP TRIGGER legacy_live_release_guard;DROP TRIGGER legacy_live_release_activate;DROP TRIGGER legacy_service_board_policy_guard;INSERT INTO legacy_service_board_policies(source,source_board,board_id,visibility,policy_json,notice_json) VALUES('fixture','free',2,'public','{}','[]');INSERT INTO legacy_live_releases(source,actor_id) VALUES('fixture',1)");
 exercise(true);
 db.exec('UPDATE posts SET author_id=999999 WHERE id IN (240000,239998,239996,120000,1018)');
 for(const actor of actors)for(const o of [{},{page:500},{order:'popular'},{order:'comments',category:'even'},{order:'views'},{cursor:'n.1.1700000000.1'},{mode:'body',q:'Rare body %_'}])compare('legacy-orphan',actor,o,false,false);
 console.log(JSON.stringify({result:categoryExperiments?'category experiment parity passed':'exact dev.190 parity passed',comparisons,...(!categoryExperiments?{orphanAuthor:true,liveAndNormal:true,permissions:true,guest:true,gallery:true}:{})}));
}finally{db.close()}
