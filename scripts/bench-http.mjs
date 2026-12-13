// Public GET only. Pair each page with health on the same reused connection
// to estimate transport/edge noise; the difference is not a CPU-time metric.
import assert from 'node:assert/strict';
const remote=process.argv.includes('--remote');
const base=remote?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
const rounds=Number(process.argv.find(a=>a.startsWith('--rounds='))?.split('=')[1]??11);
assert.ok(Number.isInteger(rounds)&&rounds>=3&&rounds<=21);
const paths=['/','/board/patch','/board/free','/latest','/latest-comments','/search?q=patch','/board/patch/post/93','/board/photo'];
const selected=remote?paths:paths.filter(x=>!x.startsWith('/board/patch')&&x!=='/board/photo');
const rows=Object.fromEntries(['/health',...selected].map(p=>[p,[]]));
async function request(path){
 const start=performance.now();
 const r=await fetch(base+path,{redirect:'manual',headers:{'Sec-Purpose':'prefetch'},signal:AbortSignal.timeout(15000)});
 const ttfb=performance.now()-start,body=await r.arrayBuffer();
 assert.equal(r.status,200,path);
 return {ttfb,bytes:body.byteLength,pop:r.headers.get('cf-ray')?.split('-').pop()??null};
}
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
await request('/health');
for(let i=0;i<rounds;i++){
 for(const path of selected.map((_,j)=>selected[(j+i)%selected.length])){
  const a=await request('/health'),r=await request(path),b=await request('/health');
  rows['/health'].push(a,b);rows[path].push({...r,baseline:(a.ttfb+b.ttfb)/2,delta:r.ttfb-(a.ttfb+b.ttfb)/2});
 }
}
const n=x=>+x.toFixed(2);
for(const [path,v] of Object.entries(rows)){
 const t=v.map(x=>x.ttfb).sort((a,b)=>a-b);
 console.log(JSON.stringify({path,n:v.length,ttfb:n(median(t)),min:n(t[0]),p95:n(t[Math.ceil(t.length*.95)-1]),max:n(t.at(-1)),baseline:v[0].baseline===undefined?null:n(median(v.map(x=>x.baseline))),delta:v[0].delta===undefined?null:n(median(v.map(x=>x.delta))),bytes:v[0].bytes,pops:[...new Set(v.map(x=>x.pop))]}));
}
