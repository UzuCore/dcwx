// Public, anonymous Chromium navigation measurements; no writes, credentials
// or external browsing. The temporary browser/profile are always closed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const remote=process.argv.includes('--remote'),base=remote?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
const mainPath=process.argv.find(x=>x.startsWith('--path='))?.slice(7)??'/';
assert.ok(mainPath.startsWith('/')&&!mainPath.startsWith('//')&&!mainPath.includes('\\')&&new URL(mainPath,base).origin===base);
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
assert.ok(chrome,'Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-load-bench-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
let ws,call;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup');try{port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0])||0}catch(e){if(!['ENOENT','EBUSY','EPERM'].includes(e.code))throw e}if(!port)await delay(100)}
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let seq=0;const pending=new Map();
 ws.addEventListener('message',e=>{const v=JSON.parse(e.data),p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p[1](Error(v.error.message)):p[0](v.result)}});
 call=(method,params={})=>new Promise((ok,no)=>{const id=++seq;pending.set(id,[ok,no]);ws.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 await call('Page.enable');await call('Network.enable');await call('Performance.enable');
 await call('Network.setExtraHTTPHeaders',{headers:{'Sec-Purpose':'prefetch'}});
 const gpu=process.argv.includes('--gpu');
 if(gpu)await call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
  // Probe the real production context, not a synthetic GPU benchmark.
  // Only time RAF callbacks that submit crowd GL drawing. GPU queries are
  // optional, asynchronous and invalidated on disjoint/context loss.
  const probe=window.__cbGpuProbe={enabled:false,ctx:null,ext:null,frames:[],gpu:[],disjoint:0,pending:[],active:false,query:null,draws:0};
  const nativeGet=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...args){
   const gl=nativeGet.call(this,type,...args);
   if(type==='webgl2'&&gl&&this.hasAttribute('data-crowd-webgl')&&!probe.ctx){
    probe.ctx=gl;probe.ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    for(const key of ['clear','drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
     const fn=gl[key];gl[key]=function(...a){
      if(probe.enabled&&probe.active){
       if(probe.draws++===0&&probe.ext&&probe.pending.length<12&&!gl.isContextLost()){
        const q=gl.createQuery();if(q){try{gl.beginQuery(probe.ext.TIME_ELAPSED_EXT,q);probe.query=q}catch{gl.deleteQuery(q)}}
       }
      }
      return fn.apply(this,a);
     };
    }
   }
   return gl;
  };
  const drain=()=>{
   const gl=probe.ctx,ext=probe.ext;if(!gl||!ext)return;
   if(gl.isContextLost()||gl.getParameter(ext.GPU_DISJOINT_EXT)){
    probe.disjoint++;for(const q of probe.pending)gl.deleteQuery(q);probe.pending=[];return;
   }
   probe.pending=probe.pending.filter(q=>{
    if(!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))return true;
    const ns=gl.getQueryParameter(q,gl.QUERY_RESULT);if(Number.isFinite(ns)&&ns>0)probe.gpu.push(ns/1e6);
    gl.deleteQuery(q);return false;
   });
  };
  const nativeRAF=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=cb=>nativeRAF(ts=>{
   if(!probe.enabled||!probe.ctx){cb(ts);return}
   probe.active=true;probe.draws=0;probe.query=null;const start=performance.now();
   try{cb(ts)}finally{
    const end=performance.now(),gl=probe.ctx,ext=probe.ext;
    probe.active=false;
    if(probe.query&&ext){gl.endQuery(ext.TIME_ELAPSED_EXT);probe.pending.push(probe.query);probe.query=null}
    if(probe.draws)probe.frames.push({ts,cpu:end-start,draws:probe.draws});
    drain();
   }
  });
  probe.finish=()=>{probe.enabled=false;drain();const gl=probe.ctx;if(gl)for(const q of probe.pending)gl.deleteQuery(q);probe.pending=[];return {frames:probe.frames,gpu:probe.gpu,disjoint:probe.disjoint,extension:!!probe.ext,contextLost:gl?.isContextLost()??null}};
 })()`});
 const nav=async path=>{
  await ev('window.__cbLoading=true');
  const result=await call('Page.navigate',{url:base+path});assert.ok(!result.errorText,result.errorText);
  const until=Date.now()+15000;
  while(Date.now()<until){try{if(await ev("!window.__cbLoading&&document.readyState==='complete'&&!!document.querySelector('main')&&location.origin==="+JSON.stringify(base)+"&&(location.pathname+location.search)==="+JSON.stringify(path)))break}catch{}await delay(60)}
  assert.ok(await ev("document.readyState==='complete'&&!window.__cbLoading&&!!document.querySelector('main')"));
  // Wait for load timings and the conditional desktop controller, not GPU FPS.
  await delay(800);
  const data=await ev(`(()=>{const n=performance.getEntriesByType('navigation')[0],p=performance.getEntriesByType('paint'),r=performance.getEntriesByType('resource'),canvas=document.querySelector('[data-crowd-webgl]'),gl=canvas?.getContext('webgl2'),ext=gl?.getExtension('WEBGL_debug_renderer_info');return {ttfb:n.responseStart-n.startTime,dom:n.domContentLoadedEventEnd,load:n.loadEventEnd,fcp:p.find(x=>x.name==='first-contentful-paint')?.startTime??null,documentBytes:n.encodedBodySize,resourceBytes:r.reduce((s,x)=>s+x.transferSize,0),requests:r.length,networkResources:r.filter(x=>x.transferSize>0).length,crowdResources:r.filter(x=>/crowd.*\\.js/.test(x.name)).length,renderer:gl?(ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)):null}})()`);
  const m=Object.fromEntries((await call('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]));
  return {...data,scriptMs:m.ScriptDuration===undefined?null:m.ScriptDuration*1000,layoutMs:m.LayoutDuration===undefined?null:m.LayoutDuration*1000,taskMs:m.TaskDuration===undefined?null:m.TaskDuration*1000};
 };
 for(const width of [390,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  const samples={cold:[],warm:[]};
  for(let i=0;i<3;i++){
   await call('Network.clearBrowserCache');
   samples.cold.push(await nav(mainPath));
   await nav('/board/free');
   samples.warm.push(await nav(mainPath));
  }
  const summary=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,Object.fromEntries(Object.keys(v[0]).map(key=>[key,typeof v[0][key]==='number'?v.map(x=>x[key]).sort((a,b)=>a-b)[1]:v[0][key]]))]));
  console.log(JSON.stringify({path:mainPath,width,rounds:3,summary}));
  if(width===390)assert.ok([...samples.cold,...samples.warm].every(x=>x.crowdResources===0),'mobile must not download crowd');
 }
 if(gpu){
  await ev('window.__cbGpuProbe.enabled=true');await delay(6000);
  const result=await ev('window.__cbGpuProbe.finish()');
  const quant=(a,q)=>a.length?+a.slice().sort((x,y)=>x-y)[Math.max(0,Math.ceil(a.length*q)-1)].toFixed(3):null;
  const intervals=result.frames.slice(1).map((x,i)=>x.ts-result.frames[i].ts);
  console.log(JSON.stringify({gpuProbe:true,sampleMs:6000,frames:result.frames.length,fps:intervals.length?+(1000*intervals.length/intervals.reduce((a,b)=>a+b,0)).toFixed(2):null,intervalMedian:quant(intervals,.5),intervalP95:quant(intervals,.95),cpuMedian:quant(result.frames.map(x=>x.cpu),.5),cpuP95:quant(result.frames.map(x=>x.cpu),.95),gpuSamples:result.gpu.length,gpuMedian:quant(result.gpu,.5),gpuP95:quant(result.gpu,.95),drawsMedian:quant(result.frames.map(x=>x.draws),.5),extension:result.extension,disjoint:result.disjoint,contextLost:result.contextLost}));
 }
}finally{
 if(call&&ws?.readyState===1)try{await Promise.race([call('Browser.close'),delay(800)])}catch{}
 ws?.close();proc.kill();await delay(400);rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
