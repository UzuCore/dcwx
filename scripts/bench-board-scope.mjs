import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {groupGate} from '../src/group-access.ts';
import {boardListScope} from '../src/board-list.ts';
const db=new DatabaseSync(':memory:');
try{
 for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@example.invalid','Fixture','!fixture','admin',10),(2,'member','member@example.invalid','Member','!fixture','member',1); BEGIN; WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body,pinned,category,secret) SELECT i,2,1,'Synthetic '||i,CASE WHEN i%200=0 THEN 'needle' ELSE 'ordinary' END||printf('%0256d',i),CASE WHEN i%1000=0 THEN 1 ELSE 0 END,CASE WHEN i%2=0 THEN 'even' ELSE 'odd' END,CASE WHEN i%50=0 THEN 1 ELSE 0 END FROM n; COMMIT;");
 const oldWhere=['p.board_id=?','p.deleted=0','EXISTS(SELECT 1 FROM boards b WHERE b.id=p.board_id AND '+groupGate('b.group_id','?','?=1')+')','(p.secret=0 OR p.author_id=?)'];
 const scope=boardListScope(2,false,2),oldArgs=[2,0,2,2];
 const projection='SELECT p.id,p.title,p.category,p.pinned,p.created_at,p.author_id,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,p.comment_count,p.secret,p.good_count,p.bad_count,p.view_count FROM posts p JOIN users u ON u.id=p.author_id WHERE ';
 const cases=[
  ['first',' ORDER BY p.pinned DESC,p.id DESC LIMIT 51 OFFSET 0',[]],
  ['deep-numbered',' ORDER BY p.pinned DESC,p.id DESC LIMIT 51 OFFSET 19960',[]],
  ['seek',' AND p.pinned=0 AND p.id<? ORDER BY p.id DESC LIMIT 51',[50000]],
  ['sparse-search',' AND p.title LIKE ? ORDER BY p.pinned DESC,p.id DESC LIMIT 51',['%9999%']],
  ['category-deep',' AND p.category=? ORDER BY p.pinned DESC,p.id DESC LIMIT 51 OFFSET 5000',['even']]
 ];
 const results=[];
 for(const [name,suffix,extra] of cases){
  const queries=[projection+oldWhere.join(' AND ')+suffix,projection+scope.where.join(' AND ')+suffix],args=[oldArgs.concat(extra),scope.args.concat(extra)],stmts=queries.map(q=>db.prepare(q));
  assert.deepEqual(stmts[1].all(...args[1]),stmts[0].all(...args[0]));
  const times=[[],[]];
  for(let warm=0;warm<5;warm++)for(let k=0;k<2;k++)stmts[k].all(...args[k]);
  for(let i=0;i<21;i++)for(const k of i%2?[1,0]:[0,1]){const t=performance.now();for(let j=0;j<10;j++)stmts[k].all(...args[k]);times[k].push((performance.now()-t)/10)}
  const [before,after]=times.map(x=>x.sort((a,b)=>a-b)[10]);
  results.push({name,beforeMs:before,afterMs:after,improvementPercent:(1-after/before)*100,plan:db.prepare('EXPLAIN QUERY PLAN '+queries[1]).all(...args[1]).map(x=>x.detail)});
 }
 // Membership changes after the board frame must still be respected.
 db.exec('UPDATE board_groups SET members_only=1 WHERE id=1');
 const q=projection+scope.where.join(' AND ')+' ORDER BY p.id DESC LIMIT 10';
 assert.deepEqual(db.prepare(q).all(...scope.args),[]);
 db.exec('INSERT INTO group_members(group_id,user_id) VALUES(1,2)');
 assert.equal(db.prepare(q).all(...scope.args).length,10);
 db.exec('UPDATE users SET active=0 WHERE id=2');
 assert.deepEqual(db.prepare(q).all(...scope.args),[]);
 console.log(JSON.stringify({posts:100000,samples:21,results,permissionParity:true},null,2));
}finally{db.close()}
