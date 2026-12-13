// Compare production read-only queries to the exact dev.190 source; never print rows.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {execFileSync,spawnSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {fileURLToPath} from 'node:url';
import {boardPageSnapshotQuery} from '../src/board-list.ts';
const root=fileURLToPath(new URL('../',import.meta.url));
const source=execFileSync('git',['show','4891996:src/board-list.ts'],{cwd:root,encoding:'utf8'}).replace(/from '(\.\/[^']+)'/g,(_,path)=>`from '${new URL(path,new URL('../src/',import.meta.url)).href}'`);
const prior=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));
const defaults={order:'latest',mode:'all',q:'',category:'',page:1,cursor:''};
const cases=[['patch-deep','patch',{page:500}],['patch-category-deep','patch',{page:500,category:'fixture-no-match-191'}],['patch-category-first','patch',{category:'fixture-no-match-191'}],['patch-category-cursor','patch',{cursor:'n.1.9999999999.9999999',category:'fixture-no-match-191'}],['patch-cursor','patch',{cursor:'n.1.9999999999.9999999'}],['free-title','free',{q:'patch',mode:'title'}],['free-body','free',{q:'patch',mode:'body'}],['free-ranked','free',{order:'popular'}],['free-comments','free',{order:'comments'}],['gallery-deep','photo',{page:500}]];
function literal(q){assert.ok(q);let i=0;assert.match(q.sql,/^WITH\b/i);assert.ok(!q.sql.includes(';'));const sql=q.sql.replace(/\?/g,()=>{const v=q.args[i++];assert.ok(typeof v==='string'||Number.isSafeInteger(v));return typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'"});assert.equal(i,q.args.length);return sql}
function read(qs){const chunks=[];let chunk=[],length=0;for(const q of qs){const s=literal(q);if(chunk.length&&length+s.length>14000){chunks.push(chunk);chunk=[];length=0}chunk.push(s);length+=s.length+2}if(chunk.length)chunks.push(chunk);const rows=chunks.flatMap(part=>{const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','cloudboard-db','--config','wrangler.preview.jsonc','--remote','--command',part.join(';\n'),'--json'],{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});assert.equal(r.status,0,'remote read failed '+(r.error?.code??''));return JSON.parse(r.stdout)});assert.equal(rows.length,qs.length);for(const x of rows)assert.ok(x.success&&x.meta.rows_written===0&&x.meta.changed_db===false);return rows}
const measurements=cases.map(()=>[[],[]]);
for(let round=0;round<3;round++){
 const order=round%2?[1,0]:[0,1];const qs=cases.flatMap(([,slug,o])=>order.map(i=>(i?boardPageSnapshotQuery:prior.boardPageSnapshotQuery)(slug,0,false,0,{...defaults,...o})));
 const rows=read(qs);for(let i=0;i<cases.length;i++){const [a,b]=rows.slice(i*2,i*2+2);assert.ok(isDeepStrictEqual(a.results,b.results),cases[i][0]+' mismatch');for(let j=0;j<2;j++){const r=rows[i*2+j];measurements[i][order[j]].push({count:r.results.length,rows:r.meta.rows_read,ms:r.meta.timings?.sql_duration_ms??r.meta.duration})}}
}
const median=a=>a.slice().sort((a,b)=>a-b)[1];
for(let i=0;i<cases.length;i++)console.log(JSON.stringify({name:cases[i][0],results:Object.fromEntries(['baseline','current'].map((v,j)=>[v,{count:measurements[i][j][0].count,rows_read:measurements[i][j].map(x=>x.rows),sql_ms:measurements[i][j].map(x=>x.ms),median:median(measurements[i][j].map(x=>x.ms))}]))}));
