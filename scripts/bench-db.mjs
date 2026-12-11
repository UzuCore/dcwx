import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
const sql=new DatabaseSync(':memory:');
for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
sql.exec("INSERT INTO users(id,username,email,display_name,password_hash) VALUES (1,'bench','bench@example.invalid','Bench','fixture');");
const n=20000,comments=10;
const p=sql.prepare("INSERT INTO posts(board_id,author_id,title,body,category) VALUES (2,1,?,?,'bench')");
const c=sql.prepare("INSERT INTO comments(post_id,author_id,body) VALUES (?,1,'test')");
sql.exec('BEGIN');
for(let i=1;i<=n;i++){p.run('post '+i,'body '+i);for(let j=0;j<comments;j++)c.run(i);}
sql.exec('COMMIT');
const old="SELECT p.id,p.title,p.category,p.pinned,p.created_at,u.display_name,(SELECT COUNT(*) FROM comments WHERE post_id=p.id AND deleted=0) comment_count FROM posts p JOIN users u ON u.id=p.author_id WHERE p.board_id=2 AND p.deleted=0 ORDER BY p.pinned DESC,p.id DESC LIMIT 50 OFFSET 10000";
const fresh=old.replace('(SELECT COUNT(*) FROM comments WHERE post_id=p.id AND deleted=0) comment_count','p.comment_count');
const keyset=fresh.replace('ORDER BY p.pinned DESC,p.id DESC LIMIT 50 OFFSET 10000','AND p.pinned=0 AND p.id<10001 ORDER BY p.id DESC LIMIT 50');
function sample(query){const st=sql.prepare(query);for(let i=0;i<10;i++)st.all();const samples=[];for(let i=0;i<60;i++){const start=performance.now();st.all();samples.push(performance.now()-start);}samples.sort((a,b)=>a-b);return {median_ms:Number(samples[30].toFixed(4)),p95_ms:Number(samples[56].toFixed(4)),plan:sql.prepare('EXPLAIN QUERY PLAN '+query).all().map(r=>r.detail)};}
console.log(JSON.stringify({posts:n,comments:n*comments,rows_per_page:50,offset:10000,iterations:60,sameResults:JSON.stringify(sql.prepare(old).all())===JSON.stringify(sql.prepare(fresh).all())&&JSON.stringify(sql.prepare(fresh).all())===JSON.stringify(sql.prepare(keyset).all()),old:sample(old),materialized:sample(fresh),keyset:sample(keyset)},null,2));
sql.close();
