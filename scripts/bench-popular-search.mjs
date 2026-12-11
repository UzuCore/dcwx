// Maximum approved keyword fixture, isolated SQLite; no user search history.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {popularSql,recordSearchSql} from '../src/popular-search.ts';
const db=new DatabaseSync(':memory:');
for(const f of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
db.exec("UPDATE settings SET value='1' WHERE key='popular_search_enabled'");
const term=db.prepare('INSERT INTO search_terms(term) VALUES(?)');
const hit=db.prepare(recordSearchSql),today=21000;
db.exec('BEGIN');for(let i=0;i<100;i++)term.run('keyword '+i);
for(let day=today-29;day<=today;day++)for(let i=0;i<100;i++)hit.get(day,day%30,'keyword '+i,0,day,day);
db.exec('COMMIT');
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM search_term_hits').get().n,3000);
const rank=db.prepare(popularSql),args=[today-6,today];
assert.equal(rank.all(...args).length,10);assert.ok(rank.all(...args).every(x=>x.hits===7));
function median(fn){for(let i=0;i<20;i++)fn();const t=[];for(let i=0;i<100;i++){const s=performance.now();fn();t.push(performance.now()-s);}return t.sort((a,b)=>a-b)[50];}
console.log('100 approved terms, 3000 retained day slots, 10 ranked results, 100 iterations');
console.log('rank_ms='+median(()=>rank.all(...args)).toFixed(4)+' match_write_ms='+median(()=>hit.get(today,today%30,'keyword 1',0,today,today)).toFixed(4)+' unknown_term_ms='+median(()=>hit.get(today,today%30,'unknown term',0,today,today)).toFixed(4));
db.close();
