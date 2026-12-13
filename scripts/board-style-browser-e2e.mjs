// Focused visual QA for a synthetic local board, both appearance modes.
// Local QA: apply tests/fixtures/pagination.sql, run pagination checks,
// then apply tests/fixtures/board-style.sql before running this script.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-crowd-browser-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
let ws,call,count=0;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');try{port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0])||0}catch(error){if(!['ENOENT','EBUSY','EPERM'].includes(error.code))throw error}if(!port)await delay(100)}
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[],requests=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text);else if(v.method==='Network.requestWillBeSent')requests.push(v.params.request.url)});
 call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 const width=(n,height=900,scale=1)=>call('Emulation.setDeviceMetricsOverride',{width:n,height,deviceScaleFactor:scale,mobile:false});

 await call('Page.enable');
 await call('Runtime.enable');
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await width(1366);
 await nav('/board/free?category=QA');
 // The test uses synthetic pagination rows with controlled counts.
 const qa=()=>ev("document.querySelectorAll('[data-table=board] tbody tr').length===20");
 check('fixture list present',await qa());
 const palette=(mode)=>ev("document.documentElement.dataset.mode==="+JSON.stringify(mode));
 const setMode=async mode=>{
  if(!await palette(mode))await ev("document.querySelector('#cb-appearance').click()");
  await wait("document.documentElement.dataset.mode==="+JSON.stringify(mode));
 };
 const validate=()=>ev("(()=>{const table=document.querySelector('[data-table=board]'),rows=[...table.querySelectorAll('tbody tr')],root=document.documentElement,all=[...table.querySelectorAll('.recommend-count')],positive=all.filter(x=>x.classList.contains('positive')),idle=all.filter(x=>!x.classList.contains('positive')),comments=[...table.querySelectorAll('.comment-count')],pins=[...table.querySelectorAll('.board-pin')],s=e=>getComputedStyle(e),rect=e=>e.getBoundingClientRect(),rgb=c=>c.match(/[\\d.]+/g).slice(0,3).map(Number),lum=c=>rgb(c).map(x=>{x/=255;return x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)}).reduce((n,x,i)=>n+x*[.2126,.7152,.0722][i],0),contrast=(a,b)=>{const l=[lum(a),lum(b)].sort((a,b)=>a-b);return (l[1]+.05)/(l[0]+.05)};return {ok:root.scrollWidth<=root.clientWidth+1&&positive.length>0&&idle.length>0&&comments.length>0&&pins.length===3&&pins.every(e=>e.closest('td').dataset.column==='0'&&e.querySelector('svg')&&!e.textContent.trim())&&all.length+pins.length===rows.length&&s(positive[0]).backgroundColor!==s(idle[0]).backgroundColor&&all.every(e=>s(e).display==='inline-flex'&&parseFloat(s(e).borderTopLeftRadius)>=100&&rect(e).height>=22&&rect(e).left>=rect(e.closest('td')).left-1&&rect(e).right<=rect(e.closest('td')).right+1&&contrast(s(e).color,s(e).backgroundColor)>=4.5)&&pins.every(e=>contrast(s(e).color,s(e).backgroundColor)>=4.5)&&comments.every(e=>/^\\+\\d+$/.test(e.textContent)&&rect(e).right<=rect(e.closest('td')).right+1)&&rows.every(r=>{const c=r.querySelectorAll('td');if(c.length!==4)return false;return [...c].every(e=>rect(e).right<=rect(table).right+1)&&(innerWidth<=640?rect(c[0]).right<=rect(c[1]).left&&rect(c[1]).top<rect(c[2]).top:true) }),badges:all.length,positive:positive.length,comments:comments.length,pins:pins.length,contrast:contrast(s(positive[0]).color,s(positive[0]).backgroundColor)}})()");
 for(const mode of ['light','dark']){
  await setMode(mode);
  for(const size of [320,390,768,1366,1920]){
   await width(size,1000);await wait('innerWidth==='+size);
   const result=await validate();
   check(mode+' '+size+'px badge contrast, layout, numbers '+JSON.stringify(result),result.ok);
   if(size===390||size===1366){
    await ev("window.scrollTo(0,Math.max(0,document.querySelector('[data-table=board]').getBoundingClientRect().top+scrollY-90))");
    await delay(100);
    const shot=await call('Page.captureScreenshot',{format:'jpeg',quality:88,captureBeyondViewport:false});
    if(process.argv.includes('--capture-ui'))writeFileSync('.wrangler/e2e/ui-board-'+mode+'-'+size+'.jpg',Buffer.from(shot.data,'base64'));
   }
  }
 }
 check('guest has no bulk controls',await ev("!document.querySelector('[data-bulk-select],input[name^=bulk_]')"));
 await nav('/');
 check('home recent comments stay with linked title',await ev("(()=>{const a=[...document.querySelectorAll('.home-feed .feed-title .comment-count')];return a.length>0&&a.every(e=>/^\\+\\d+$/.test(e.textContent)&&e.closest('a')&&e.previousElementSibling?.classList.contains('feed-title-text'))&&document.querySelector('.board-recent-grid .comment-count')!==null})()"));
 console.log('Board style browser '+count+' passed');
}finally{
 ws?.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
