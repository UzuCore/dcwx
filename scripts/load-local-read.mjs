// Disposable loopback fixture only. Never allow a configurable remote host.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {Agent,get} from 'node:http';
const base='http://127.0.0.1:8794',agent=new Agent({keepAlive:true,maxSockets:100,maxFreeSockets:16,timeout:30000});
assert.ok(existsSync('.wrangler/e2e/private/initial-admin.json'),'Isolated fixture required');
const version=(await (await fetch(base+'/health')).json()).version;
assert.match(version,/^0\.35\.0-dev\.\d+$/);
const paths=[['/',200],['/board/free',200],['/search?q=pagination',200],['/latest-comments',200],['/admin',403]];
const read=([path,status])=>new Promise((resolve,reject)=>{
 const start=performance.now();
 const req=get(base+path,{agent,headers:{Purpose:'prefetch','Sec-Purpose':'prefetch',Cookie:'cb_csrf='+'a'.repeat(64)}},r=>{
  let bytes=0;r.on('data',b=>bytes+=b.length);r.on('error',reject);
  r.on('end',()=>{try{assert.equal(r.statusCode,status,path);assert.ok(bytes>0&&/no-store/.test(r.headers['cache-control']),path);resolve(performance.now()-start)}catch(e){reject(e)}});
 });
 req.on('error',reject);req.setTimeout(30000,()=>req.destroy(Error('Loopback request timeout')));
});
try{
 for(const n of [100,500,1000]){
  const start=performance.now(),settled=await Promise.allSettled(Array.from({length:n},(_,i)=>read(paths[i%paths.length])));
  const elapsed=performance.now()-start,values=settled.filter(r=>r.status==='fulfilled').map(r=>r.value).sort((a,b)=>a-b);
  const report={logicalClients:n,maxSockets:100,passed:values.length,failed:n-values.length,elapsedMs:elapsed,requestsPerSecond:n*1000/elapsed,p50Ms:values[Math.floor(values.length*.5)],p95Ms:values[Math.floor(values.length*.95)],peakRssBytes:process.memoryUsage().rss};
  console.log(JSON.stringify(report));assert.equal(values.length,n,settled.find(r=>r.status==='rejected')?.reason?.message);
 }
}finally{agent.destroy()}
