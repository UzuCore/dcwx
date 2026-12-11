import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@example.invalid','Fixture','fixture','admin',10); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body,pinned) SELECT i,2,1,'Fixture '||i,'fixture',CASE WHEN i%1000=0 THEN 1 ELSE 0 END FROM n");
function sample(sql,args=[]){
 const stmt=db.prepare(sql);for(let i=0;i<5;i++)stmt.all(...args);
 const times=[];for(let i=0;i<30;i++){const t=performance.now();stmt.all(...args);times.push(performance.now()-t);}
 times.sort((a,b)=>a-b);return {median_ms:+times[15].toFixed(4),p95_ms:+times[28].toFixed(4),plan:db.prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail)};
}
function compare(before,after,args=[]){
 const a=db.prepare(before).all(...args),b=db.prepare(after).all(...args);
 if(JSON.stringify(a)!==JSON.stringify(b))throw Error('Index changes altered results');
 return {rows:a.length,before:sample(before,args),after:sample(after,args)};
}
const board=index=>'SELECT id FROM posts INDEXED BY '+index+' WHERE board_id=? AND deleted=0 ORDER BY id DESC LIMIT 500';
const notice=index=>'SELECT id FROM posts INDEXED BY '+index+' WHERE deleted=0 AND pinned=1 AND secret=0 ORDER BY id DESC LIMIT 100';
console.log(JSON.stringify({fixture_posts:100000,iterations:30,board:compare(board('posts_board_idx'),board('posts_board_recent_idx'),[2]),notice:compare(notice('posts_moderation_idx'),notice('posts_public_notice_idx'))},null,2));
db.close();
