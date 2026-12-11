import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {searchQuery,searchStart,SEARCH_SPAN} from '../src/search.ts';
const db=new DatabaseSync(':memory:');
for(const file of readdirSync(new URL('../migrations/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
db.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'fixture','fixture@example.invalid','Fixture','fixture','admin',10); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<100000) INSERT INTO posts(id,board_id,author_id,title,body) SELECT i,2,1,'Fixture '||i,CASE WHEN i=99999 THEN 'rare-marker benchmark ' ELSE 'ordinary benchmark text ' END||printf('%0256d',i) FROM n");
const query=searchQuery({uid:0,admin:false,level:0},'rare-marker','all',searchStart(100000));
const baselineArgs=[...query.args];baselineArgs[3]=1;
const stmt=db.prepare(query.sql);
const expected=stmt.all(...baselineArgs),actual=stmt.all(...query.args);
if(expected.length!==1||JSON.stringify(expected)!==JSON.stringify(actual))throw Error('Fixture results differ');
function measure(args){for(let i=0;i<5;i++)stmt.all(...args);const times=[];for(let i=0;i<30;i++){const t=performance.now();stmt.all(...args);times.push(performance.now()-t);}times.sort((a,b)=>a-b);return {median_ms:+times[15].toFixed(4),p95_ms:+times[28].toFixed(4)};}
console.log(JSON.stringify({rows:100000,window:SEARCH_SPAN,iterations:30,full_range:measure(baselineArgs),bounded:measure(query.args),result_count:actual.length,plan:db.prepare('EXPLAIN QUERY PLAN '+query.sql).all(...query.args).map(x=>x.detail)},null,2));
db.close();
