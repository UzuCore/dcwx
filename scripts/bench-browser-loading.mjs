// Public, anonymous Chromium navigation measurements; no writes, credentials
// or external browsing. The temporary browser/profile are always closed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const remote=process.argv.includes('--remote'),base=remote?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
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
 await call('Page.enable');await call('Network.enable');
 await call('Network.setExtraHTTPHeaders',{headers:{'Sec-Purpose':'prefetch'}});
 const nav=async path=>{
  await ev('window.__cbLoading=true');
  const result=await call('Page.navigate',{url:base+path});assert.ok(!result.errorText,result.errorText);
  const until=Date.now()+15000;
  while(Date.now()<until){try{if(await ev("!window.__cbLoading&&document.readyState==='complete'&&!!document.querySelector('main')&&location.origin==="+JSON.stringify(base)+"&&location.pathname==="+JSON.stringify(path)))break}catch{}await delay(60)}
  assert.ok(await ev("document.readyState==='complete'&&!window.__cbLoading&&!!document.querySelector('main')"));
  // Wait for load timings and the conditional desktop controller, not GPU FPS.
  await delay(800);
  return ev(`(()=>{const n=performance.getEntriesByType('navigation')[0],p=performance.getEntriesByType('paint'),r=performance.getEntriesByType('resource'),canvas=document.querySelector('[data-crowd-webgl]'),gl=canvas?.getContext('webgl2'),ext=gl?.getExtension('WEBGL_debug_renderer_info');return {ttfb:n.responseStart-n.startTime,dom:n.domContentLoadedEventEnd,load:n.loadEventEnd,fcp:p.find(x=>x.name==='first-contentful-paint')?.startTime??null,documentBytes:n.encodedBodySize,resourceBytes:r.reduce((s,x)=>s+x.transferSize,0),requests:r.length,networkResources:r.filter(x=>x.transferSize>0).length,crowdResources:r.filter(x=>/crowd.*\\.js/.test(x.name)).length,renderer:gl?(ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)):null}})()`);
 };
 for(const width of [390,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  const samples={cold:[],warm:[]};
  for(let i=0;i<3;i++){
   await call('Network.clearBrowserCache');
   samples.cold.push(await nav('/'));
   await nav('/board/free');
   samples.warm.push(await nav('/'));
  }
  const summary=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,Object.fromEntries(Object.keys(v[0]).map(key=>[key,typeof v[0][key]==='number'?v.map(x=>x[key]).sort((a,b)=>a-b)[1]:v[0][key]]))]));
  console.log(JSON.stringify({width,rounds:3,summary}));
  if(width===390)assert.ok([...samples.cold,...samples.warm].every(x=>x.crowdResources===0),'mobile must not download crowd');
 }
}finally{
 if(call&&ws?.readyState===1)try{await Promise.race([call('Browser.close'),delay(800)])}catch{}
 ws?.close();proc.kill();await delay(400);rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
