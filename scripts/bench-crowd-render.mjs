// Local, deterministic WebGL comparison. No production requests, no auth,
// no dependency on the live site. The actual GL renderer is reported.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {existsSync,mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import * as currentModel from '../src/client/crowd-model.js';
const commit=process.argv[2]??'d5bbfaa3fc4b141ad2aa40840a2f3dbc7f69f321';
assert.match(commit,/^[a-f0-9]{7,40}$/);
const soakSeconds=Number(process.argv.find(a=>a.startsWith('--soak-seconds='))?.split('=')[1]??60);
assert.ok(Number.isInteger(soakSeconds)&&soakSeconds>=60&&soakSeconds<=600,'Bounded soak duration');
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
assert.ok(chrome,'Chromium required');
const req=createRequire(import.meta.url),{build}=createRequire(req.resolve('wrangler/package.json'))('esbuild');
mkdirSync('.wrangler',{recursive:true});
const work=mkdtempSync(resolve('.wrangler/crowd-render-bench-')),profile=mkdtempSync(join(tmpdir(),'cb-crowd-render-'));
let server,proc,ws,call;
try{
 for(const f of ['crowd-model.js','crowd-3d.js'])writeFileSync(join(work,f),execFileSync('git',['show',commit+':src/client/'+f]));
 const oldModel=await import(pathToFileURL(join(work,'crowd-model.js')).href);
 function geometryBytes(m){
  const r=m.createModelResources(),buffers=new Set();
  for(const g of [r.body,r.outline,r.shirtBody,r.shirtOutline])for(const a of [g.index,...Object.values(g.attributes)])buffers.add(a.array.buffer);
  const bytes=[...buffers].reduce((n,b)=>n+b.byteLength,0);r.dispose();return bytes;
 }
 const bytes={before:geometryBytes(oldModel),after:geometryBytes(currentModel)};
 const scripts=new Map();
 for(const [key,entry] of [['before',join(work,'crowd-3d.js')],['after','src/client/crowd-3d.js']]){
  const r=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'browser',minify:true,write:false});
  scripts.set('/'+key+'.js',r.outputFiles[0].text);
 }
 server=createServer((q,r)=>{
  if(scripts.has(q.url)){r.writeHead(200,{'Content-Type':'text/javascript'});r.end(scripts.get(q.url));return}
  r.writeHead(200,{'Content-Type':'text/html'});r.end('<!doctype html><style>html,body{margin:0;background:#f4f6f9}.public-shell{width:1180px;margin:auto;height:100px}.layer{position:fixed;inset:0}.layer canvas{position:absolute;inset:0;width:100%;height:100%}</style><div class="public-shell"></div><div class="layer"></div>');
 });
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
 const base='http://127.0.0.1:'+server.address().port;
 proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--disable-background-networking','--disable-extensions','--no-first-run','--enable-unsafe-swiftshader','--no-proxy-server','about:blank'],{stdio:'ignore'});
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 while(!existsSync(marker)){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup');await delay(100)}
 const port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0]);
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map();
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(v.id&&pending.has(v.id)){const p=pending.get(v.id);pending.delete(v.id);v.error?p[1](Error(v.error.message)):p[0](v.result)}});
 call=(method,params={})=>new Promise((ok,no)=>{const n=++id;pending.set(n,[ok,no]);ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value};
 await call('Page.enable');await call('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});await call('Page.navigate',{url:base});
 for(let i=0;i<100&&!await ev("!!document.querySelector('.layer')");i++)await delay(50);
 const result=await ev(`(async()=>{
 const modules=[await import('/before.js'),await import('/after.js')],layer=document.querySelector('.layer'),samples=[[],[]],draws=[0,0],pixels=[];
 let n=0;for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){const f=WebGL2RenderingContext.prototype[name];WebGL2RenderingContext.prototype[name]=function(...a){n++;return f.apply(this,a)}}
 const roster=()=>[0,1].map(side=>Array.from({length:12},(_,i)=>({color:i%5,shirt:i%2?null:0,scale:1,x:.25+.16*(i%4),y:.10+.15*Math.floor(i/4)+.05*(i%4),angle:.4*i,heading:.4*i,speed:18,phase:i/12,amount:1,rest:0,until:8})));
 let driver='';
 for(let round=0;round<5;round++)for(const k of round%2?[1,0]:[0,1]){
  const w=modules[k].createCrowd3d(layer,()=>{},roster());w.resize();
  const c=layer.querySelector('canvas'),gl=c.getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
  driver=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
  try{
   for(let i=0;i<4;i++){w.render(0);gl.finish()}
   if(round===0){n=0;w.render(0);gl.finish();draws[k]=n;const p=new Uint8Array(c.width*c.height*4);gl.readPixels(0,0,c.width,c.height,gl.RGBA,gl.UNSIGNED_BYTE,p);pixels[k]=p}
   const t=performance.now();for(let i=0;i<15;i++){w.render(1/24);gl.finish()}samples[k].push((performance.now()-t)/15);
  }finally{w.dispose()}
  await new Promise(r=>setTimeout(r,20));
 }
 let changed=0,max=0,total=0,active=0;
 for(let i=0;i<pixels[0].length;i+=4){let d=0;for(let j=0;j<4;j++)d=Math.max(d,Math.abs(pixels[0][i+j]-pixels[1][i+j]));if(pixels[0][i+3]||pixels[1][i+3])active++;if(d>0)changed++;max=Math.max(max,d);total+=d}
 return {driver,viewport:[1920,1080],walkers:24,samples,draws,visual:{activePixels:active,changedPixels:changed,maxDelta:max,meanDeltaOnActive:total/Math.max(1,active)}};
 })()`);
 const med=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
 const before=med(result.samples[0]),after=med(result.samples[1]);
 console.log(JSON.stringify({...result,medianMs:{before,after},improvementPercent:(1-after/before)*100,geometryBytes:bytes,geometryReductionPercent:(1-bytes.after/bytes.before)*100},null,2));
 assert.ok(result.visual.activePixels>1000,'Rendered visible figures');
 assert.ok(result.visual.meanDeltaOnActive<.2,'Preserve pixels within rounding tolerance');
 assert.ok(result.draws[1]<result.draws[0],'Fewer GL draw calls');
 if(process.argv.includes('--lifecycle')){
  // Run a sustained scene, then repeat setup/teardown. Check retained DOM
  // and post-GC JS heap, not a fabricated estimate of driver VRAM.
  await call('HeapProfiler.enable');await call('HeapProfiler.collectGarbage');
  const initial=await call('Runtime.getHeapUsage'),initialDom=await call('Memory.getDOMCounters');
  const soak=await ev(`(async()=>{
   const m=await import('/after.js'),layer=document.querySelector('.layer');
   const start=performance.now(),w=m.createCrowd3d(layer,()=>{});w.resize();let ticks=0;
   try{
    while(performance.now()-start<${soakSeconds*1000}){
     w.render(1/24);ticks++;
     if(ticks%24===0){const p=w.snapshot();if(p.length!==2||p.some(r=>r.length>12||r.some(x=>!Number.isFinite(x.x)||!Number.isFinite(x.y))))throw Error('Invalid state during soak')}
     await new Promise(r=>setTimeout(r,1000/24));
    }
   }finally{w.dispose()}
   let cycles=0;
   for(let i=0;i<24;i++){
    const x=m.createCrowd3d(layer,()=>{});x.resize();x.render(1/24);x.dispose();cycles++;
    if(layer.querySelector('canvas'))throw Error('Retained canvas');
    await new Promise(r=>setTimeout(r,30));
   }
   return {seconds:(performance.now()-start)/1000,ticks,cycles,remainingCanvases:layer.querySelectorAll('canvas').length};
  })()`);
  await call('HeapProfiler.collectGarbage');await delay(200);await call('HeapProfiler.collectGarbage');
  const final=await call('Runtime.getHeapUsage'),finalDom=await call('Memory.getDOMCounters');
  const memory={usedHeapBefore:initial.usedSize,usedHeapAfter:final.usedSize,delta:final.usedSize-initial.usedSize,domBefore:initialDom,domAfter:finalDom};
  console.log(JSON.stringify({lifecycle:soak,memory},null,2));
  assert.ok(soak.ticks>=soakSeconds*10&&soak.cycles===24&&soak.remainingCanvases===0);
  assert.ok(finalDom.documents<=initialDom.documents&&finalDom.nodes<=initialDom.nodes+2,'Unexpected retained DOM nodes');
  assert.ok(memory.delta<8*1024*1024,'Unexpected retained JS heap');
 }
}finally{
 if(call&&ws?.readyState===1)try{await Promise.race([call('Browser.close'),delay(800)])}catch{}
 ws?.close();proc?.kill();server?.close();await delay(300);
 for(const path of [work,profile])rmSync(path,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
