// Bounded read-only load on the isolated Pages E2E server only.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794',paths=['/','/board/free','/board/free?page=500','/board/free?q=fixture&mode=body','/search?q=fixture','/latest','/latest-comments'];
const health=await fetch(base+'/health');assert.equal(health.status,200);
const data=await health.json();assert.match(JSON.stringify(data),/0\.35\.0-dev\.230/);
const samples=Object.fromEntries(paths.map(p=>[p,[]]));let total=0,failures=0;
const start=performance.now();
await Promise.all(Array.from({length:4},(_,worker)=>(async()=>{let i=worker;while(performance.now()-start<30000){const path=paths[i++%paths.length],t=performance.now();try{const r=await fetch(base+path,{redirect:'manual',headers:{'Sec-Purpose':'prefetch'},signal:AbortSignal.timeout(10000)});const ttfb=performance.now()-t;await r.arrayBuffer();assert.equal(r.status,200);samples[path].push(ttfb)}catch{failures++}total++;await delay(300)}})()));
const stats=Object.fromEntries(Object.entries(samples).map(([p,a])=>{const s=a.sort((x,y)=>x-y);return [p,{n:s.length,median:s[Math.floor(s.length/2)]??null,p95:s[Math.ceil(s.length*.95)-1]??null}]}));
console.log(JSON.stringify({durationMs:Math.round(performance.now()-start),concurrency:4,total,failures,stats}));assert.equal(failures,0);
