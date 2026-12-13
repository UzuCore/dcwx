// Public GET only. Pair each page with health on the same reused connection
// to estimate transport/edge noise; the difference is not a CPU-time metric.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const remote=process.argv.includes('--remote');
const base=remote?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
const rounds=Number(process.argv.find(a=>a.startsWith('--rounds='))?.split('=')[1]??11);
assert.ok(Number.isInteger(rounds)&&rounds>=3&&rounds<=21);
const interval=Number(process.argv.find(a=>a.startsWith('--interval-ms='))?.split('=')[1]??0);
assert.ok(Number.isInteger(interval)&&interval>=0&&interval<=30000);
const paths=['/','/board/patch','/board/free','/latest','/latest-comments','/search?q=patch','/board/patch/post/93','/board/photo',...(process.argv.includes('--extended')?['/board/patch?page=2','/board/free?sort=popular','/board/free?q=patch&mode=title','/board/photo?page=2','/search?q=patch&mode=title','/search?q=patch&before=501','/board/patch/post/93?comments_after=1']:[])];
const requested=process.argv.filter(x=>x.startsWith('--path=')).map(x=>x.slice(7));
assert.ok(requested.length<=16&&requested.every(x=>x.startsWith('/')&&!x.startsWith('//')&&!x.includes('\\')&&new URL(x,base).origin===base));
const selected=requested.length?requested:remote?paths:paths.filter(x=>!x.startsWith('/board/patch')&&x!=='/board/photo');
const rows=Object.fromEntries(['/health',...selected].map(p=>[p,[]]));
async function request(path){
 const start=performance.now();
 const r=await fetch(base+path,{redirect:'manual',headers:{'Sec-Purpose':'prefetch'},signal:AbortSignal.timeout(15000)});
 const ttfb=performance.now()-start,body=await r.arrayBuffer();
 assert.equal(r.status,200,path);
 return {ttfb,bytes:body.byteLength,pop:r.headers.get('cf-ray')?.split('-').pop()??null,serverTiming:r.headers.get('server-timing')};
}
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
const began=performance.now();
await request('/health');
for(let i=0;i<rounds;i++){
 for(const path of selected.map((_,j)=>selected[(j+i)%selected.length])){
  const a=await request('/health'),r=await request(path),b=await request('/health');
  rows['/health'].push(a,b);rows[path].push({...r,baseline:(a.ttfb+b.ttfb)/2,delta:r.ttfb-(a.ttfb+b.ttfb)/2});
 }
 if(interval&&i+1<rounds)await delay(interval);
}
const n=x=>+x.toFixed(2);
if(interval){
 const corr=(a,b)=>{const am=a.reduce((s,x)=>s+x,0)/a.length,bm=b.reduce((s,x)=>s+x,0)/b.length;let xy=0,xx=0,yy=0;for(let i=0;i<a.length;i++){const x=a[i]-am,y=b[i]-bm;xy+=x*y;xx+=x*x;yy+=y*y}return xx&&yy?n(xy/Math.sqrt(xx*yy)):null};
 const search=selected.find(p=>p.startsWith('/search?'));
 console.log(JSON.stringify({elapsedMs:n(performance.now()-began),intervalMs:interval,rounds,searchDeltaCorrelations:search?Object.fromEntries(selected.filter(p=>p!==search).map(p=>[p,corr(rows[search].map(x=>x.delta),rows[p].map(x=>x.delta))])):{}}));
}
for(const [path,v] of Object.entries(rows)){
 const t=v.map(x=>x.ttfb).sort((a,b)=>a-b);
 const d=v[0].delta===undefined?null:v.map(x=>x.delta).sort((a,b)=>a-b);
 console.log(JSON.stringify({path,n:v.length,ttfb:n(median(t)),min:n(t[0]),p95:n(t[Math.ceil(t.length*.95)-1]),max:n(t.at(-1)),baseline:v[0].baseline===undefined?null:n(median(v.map(x=>x.baseline))),delta:d?n(median(d)):null,p95Delta:d?n(d[Math.ceil(d.length*.95)-1]):null,bytes:v[0].bytes,pops:[...new Set(v.map(x=>x.pop))],serverTiming:v[0].serverTiming}));
}
