// Isolated dev.190 comparison. No Wrangler, network, production data or files.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
const ref='4891996';
const source=name=>execFileSync('git',['show',ref+':src/'+name+'.ts'],{encoding:'utf8'});
const current=name=>readFileSync(new URL('../src/'+name+'.ts',import.meta.url),'utf8');
const unchanged=name=>source(name).replaceAll('\r\n','\n')===current(name).replaceAll('\r\n','\n');
async function load(code){
 const js=stripTypeScriptTypes(code).replace(/(from\s+['"])([^'"]+)(['"])/g,(_,a,s,b)=>a+(s.startsWith('.')?new URL(s,new URL('../src/',import.meta.url)).href:import.meta.resolve(s))+b);
 return import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
}
const base=await load(source('post-read'));
const next=await load(current('post-read'));
const viewsBase=await load(source('views'));
const viewsNext=await load(current('views'));
const editorBase=await load(source('editor'));
const editorNext=await load(current('editor'));
function median(values){const s=values.slice().sort((a,b)=>a-b);return +s[Math.floor(s.length/2)].toFixed(4)}
function compare(name,a,b,repeats=200,rounds=11){
 const expected=a();assert.deepEqual(b(),expected,name);
 for(let i=0;i<30;i++){a();b()}
 const timings=[[],[]];
 for(let k=0;k<rounds;k++)for(const i of k%2?[1,0]:[0,1]){
  const fn=i?b:a,t=performance.now();for(let j=0;j<repeats;j++){const value=fn();if(typeof value==='string')Buffer.byteLength(value);}timings[i].push((performance.now()-t)/repeats);
 }
 const baseline=median(timings[0]),candidate=median(timings[1]);
 console.log(JSON.stringify({name,baseline_ms:baseline,candidate_ms:candidate,change_pct:+((candidate/baseline-1)*100).toFixed(1),rounds,repeats}));
}
if(!process.argv.includes('--render-only')){
const db=new DatabaseSync(':memory:');
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec(`BEGIN;
 INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'admin','admin@invalid.test','Admin','fixture','admin',10),(2,'owner','owner@invalid.test','Owner','fixture','member',4),(3,'reader','reader@invalid.test','Reader','fixture','member',2),(4,'other','other@invalid.test','Other','fixture','member',2);
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body,secret) SELECT i,2,2,'Fixture '||i,printf('%.*c',1024,'x'),i%17=0 FROM n;
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000) INSERT INTO comments(id,post_id,author_id,body,secret) SELECT i,1,CASE WHEN i%2=0 THEN 3 ELSE 2 END,'Fixture comment '||i,i%7=0 FROM n;
 INSERT INTO comments(id,post_id,author_id,body,secret) VALUES(6001,17,2,'private',1);
 INSERT INTO attachments(id,post_id,uploader_id,object_key,name,bytes) VALUES(1,1,2,'files/public','public.txt',100),(2,17,2,'files/private','private.txt',100);
 UPDATE attachments SET state='active';UPDATE posts SET deleted=1 WHERE id=113;COMMIT;`);
 const cases=[['guest',['free',1,0,false,0]],['member',['free',1,3,false,2]],['admin',['free',1,1,true,10]],['after',['free',1,3,false,2,4000,0]],['before',['free',1,3,false,2,0,4000]],['secret-owner',['free',17,2,false,4]],['secret-denied',['free',17,3,false,2]],['secret-admin',['free',17,1,true,10]],['missing',['free',100001,0,false,0]],['moved',['notice',1,1,true,10]],['deleted',['free',113,1,true,10]]];
 let checked=0;
 const prepare=(module,args)=>Object.entries(module.detailQueries(...args)).map(([key,q])=>[key,q?db.prepare(q.sql):null,q?.args??[]]);
 const run=prepared=>Object.fromEntries(prepared.map(([key,st,args])=>[key,st?st.all(...args):[]]));
 for(const [name,args] of cases){
  const a=prepare(base,args),b=prepare(next,args);assert.deepEqual(run(b),run(a),name);checked++;
  if(!unchanged('post-read')&&['guest','member','admin','secret-denied','missing'].includes(name)){
   compare('detail-'+name+'-prepared',()=>run(a),()=>run(b),100);
   compare('detail-'+name+'-prepare-execute',()=>run(prepare(base,args)),()=>run(prepare(next,args)),25);
  }
 }
 for(const sql of ["UPDATE settings SET value='1' WHERE key='points_enabled';UPDATE boards SET read_cost=5 WHERE id=2","UPDATE boards SET read_cost=0,list_level=3,read_level=3 WHERE id=2","UPDATE boards SET list_level=0,read_level=0 WHERE id=2;UPDATE board_groups SET members_only=1 WHERE id=1","INSERT INTO group_members(group_id,user_id) VALUES(1,3)","UPDATE users SET active=0 WHERE id=3","UPDATE boards SET enabled=0 WHERE id=2"]){
  db.exec(sql);for(const [name,args] of cases){assert.deepEqual(run(prepare(next,args)),run(prepare(base,args)),name+' '+sql);checked++}
 }
 console.log(JSON.stringify({detail_equivalence_cases:checked,posts:db.prepare('SELECT count(*) AS n FROM posts').get().n,comments:db.prepare('SELECT count(*) AS n FROM comments').get().n}));
}finally{db.close()}
}
if(!process.argv.includes('--detail-only')){
const boards=[{slug:'notice',name:'공지사항'},{slug:'free',name:'자유게시판'},{slug:'patch',name:'게임패치'}];
const menus=[{id:1,title:'자료 & 링크',href:'/page/links',parent_id:null},{id:2,title:'하위',href:'/page/child',parent_id:1},{id:3,title:'소개',href:'/page/about',parent_id:null}];
const member={id:3,username:'reader',display_name:'<Member & Reader>',role:'member',level:2,active:1},admin={...member,role:'admin',level:10};
for(const [name,v,path,a,bs,ms] of [['guest',null,'/',false,boards,menus],['member',member,'/board/free/post/1',false,boards,menus],['account',member,'/account/points',false,boards,menus],['admin',admin,'/admin/posts',true,boards,menus],['login',null,'/login',false,boards,menus],['wide-menu',member,'/board/free',false,boards,Array.from({length:100},(_,i)=>({id:i+1,title:'메뉴 '+i,href:'/page/'+i,parent_id:i%2?i:null}))]]){
 const args=['Title & <X>','<p>body</p>',v,'token&','DCWX',bs,a,path,false,ms];
 assert.equal(viewsBase.layout(...args),viewsNext.layout(...args),name);
}
const rows=Array.from({length:100},(_,i)=>['<b>'+i+'</b>','글 '+i,'2026-12-14','0','123']);
for(const count of [20,50,100])for(const mode of [undefined,'board','search','activity']){
 const rs=rows.slice(0,count),headers=['#','제목','날짜','추천','조회'],highlight=rs.map((_,i)=>i%7===0);
 compare('table-'+(mode??'admin')+'-'+count,()=>viewsBase.table(headers,rs,mode,highlight),()=>viewsNext.table(headers,rs,mode,highlight),500);
}
const sparse=[['a',,'c'],,[],['<b>']];
for(const mode of [undefined,'board','search','activity'])for(const rs of [[],[['<x>']],rows,sparse])assert.equal(viewsBase.table(['#','제목'],rs,mode,[true,false]),viewsNext.table(['#','제목'],rs,mode,[true,false]));
for(const n of [-1000000000,0,1,1700000000,1800000000.001])assert.equal(viewsNext.fmtDate(n),viewsBase.fmtDate(n));
compare('date',()=>viewsBase.fmtDate(1800000000),()=>viewsNext.fmtDate(1800000000),10000);
const raw=['<p>Hello &amp; <b>world</b> <a href="/post/1">link</a></p>'.repeat(10),'<p>Paragraph <strong>test</strong> text <em>emphasis</em>.</p>'.repeat(200),'<p>Hi<img src="/media/1/1" width="20" alt="a&amp;b"></p>','<p>safe<script>bad</script><svg><foreignObject>x</foreignObject></svg><a href="java&#10;script:alert(1)">bad</a></p>'];
for(const legacy of [false,true])for(const scope of [undefined,{postId:1,ids:new Set([1]),legacy}])for(const s of raw)assert.deepEqual(editorNext.sanitizeRich(s,scope),editorBase.sanitizeRich(s,scope));
if(!unchanged('editor'))for(const [i,s] of raw.entries())compare('editor-'+i,()=>editorBase.sanitizeRich(s),()=>editorNext.sanitizeRich(s),100);
console.log(JSON.stringify({layout_equivalence_cases:6,table_edge_cases:16,date_equivalence_cases:5,editor_equivalence_cases:16}));
}
