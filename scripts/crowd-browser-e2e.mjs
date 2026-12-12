// Real Chromium: centered public pages, moving local canvas, responsive
// bounds, hidden/reduced-motion lifecycle and unchanged admin console.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-crowd-browser-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','about:blank'],{stdio:'ignore'});
let ws,call,count=0;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 while(!existsSync(marker)){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');await delay(100)}
 const port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0]),target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[],requests=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text);else if(v.method==='Network.requestWillBeSent')requests.push(v.params.request.url)});
 call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 const width=(n,height=900,scale=1)=>call('Emulation.setDeviceMetricsOverride',{width:n,height,deviceScaleFactor:scale,mobile:false});
 const motion=value=>call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
 const frames=()=>ev("JSON.stringify([...document.querySelectorAll('[data-crowd-side]')].map(c=>c.toDataURL()))");
 const info=()=>ev("(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height}};const shell=document.querySelector('.shell'),header=document.querySelector('header'),footer=document.querySelector('footer'),layer=document.querySelector('.public-crowd');return {viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,shell:rect(shell),header:rect(header),footer:rect(footer),layer:layer&&getComputedStyle(layer).display,canvas:[...document.querySelectorAll('[data-crowd-side]')].map(c=>({...rect(c),pixels:c.width*c.height,events:getComputedStyle(c).pointerEvents})),toggle:document.querySelector('[data-crowd-toggle]')?.hidden}})()");
 const nonempty=()=>ev("(()=>[...document.querySelectorAll('[data-crowd-side]')].every(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n>100&&n<d.length/4*.15}))()");
 const capture=async name=>{if(process.env.CB_CROWD_CAPTURE){const r=await call('Page.captureScreenshot',{format:'jpeg',quality:70});writeFileSync(join(process.env.CB_CROWD_CAPTURE,name+'.jpg'),Buffer.from(r.data,'base64'))}};
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await width(1920);await motion('no-preference');
 await nav('/');await wait("document.querySelector('[data-crowd-side]').width>1");
 const centered=await info();
 check('1920 centered header, shell and footer',centered.shell.width===1180&&centered.header.width===1180&&centered.footer.width===1180&&Math.abs(centered.shell.left-(centered.viewport-centered.shell.width)/2)<1);
 check('both canvas zones stop at the central content',centered.layer==='block'&&centered.canvas[0].right<=centered.shell.left+1&&centered.canvas[1].left>=centered.shell.right-1&&centered.canvas.every(c=>c.events==='none'&&c.pixels<=955000)&&centered.scroll===centered.viewport);
 check('original walkers rendered on both sides',await nonempty());
 const f=await frames();await delay(550);check('walking canvas changes over time',f!==await frames());
 check('decorative layer cannot intercept content clicks',await ev("document.elementFromPoint(80,400)?.tagName!=='CANVAS'&&document.elementFromPoint(innerWidth/2,150)?.tagName!=='CANVAS'"));
 await capture('desktop-1920');
 await ev("document.querySelector('[data-crowd-toggle]').click()");
 await delay(100);const stopped=await frames();await delay(300);check('pause stops canvas rendering',stopped===await frames());
 await nav('/board/free');await wait("document.querySelector('[data-crowd-side]').width>1");const persisted=await frames();await delay(300);check('pause persists across public pages',persisted===await frames()&&await ev("localStorage.getItem('cb-crowd-paused')==='1'"));
 await ev("document.querySelector('[data-crowd-toggle]').click()");await delay(450);check('resume restarts walking',persisted!==await frames());
 await width(1366);await delay(350);const narrowDesktop=await info();check('1366 centered and clipped to gutters',narrowDesktop.shell.width===1180&&narrowDesktop.canvas[0].right<=narrowDesktop.shell.left+1&&narrowDesktop.canvas[1].left>=narrowDesktop.shell.right-1&&narrowDesktop.scroll===narrowDesktop.viewport);await capture('desktop-1366');
 for(const n of [1280,1024,768,390,320]){await width(n);await delay(150);const m=await info();check('responsive '+n+'px: no crowd or page overflow',m.layer==='none'&&m.toggle&&m.canvas.every(c=>c.pixels===1)&&m.scroll<=m.viewport+1&&m.shell.width<=m.viewport+1&&Math.abs(m.shell.left-(m.viewport-m.shell.width)/2)<1)}
 await capture('mobile-320');
 await width(1920,1080,2);await delay(250);const retina=await info();check('high DPI canvas pixel budget',retina.canvas.every(c=>c.pixels<=955000));
 await motion('reduce');await wait("matchMedia('(prefers-reduced-motion:reduce)').matches&&getComputedStyle(document.querySelector('.public-crowd')).display==='none'&&document.querySelector('[data-crowd-toggle]').hidden&&[...document.querySelectorAll('[data-crowd-side]')].every(c=>c.width===1&&c.height===1)");const reduce=await info();check('reduced-motion disables and releases canvas',reduce.layer==='none'&&reduce.toggle&&reduce.canvas.every(c=>c.pixels===1));
 await motion('no-preference');await wait("document.querySelector('[data-crowd-side]').width>1");
 await ev("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
 await delay(100);const hidden=await frames();await delay(300);check('hidden-tab event stops rendering',hidden===await frames());
 await ev("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
 await delay(450);check('visible-tab event resumes rendering',hidden!==await frames());
 await width(1920);await nav('/login');check('login contains no crowd assets or layer',await ev("!document.querySelector('[data-crowd-side]')&&!document.querySelector('script[src^=\"/crowd.js\"]')"));
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(creds.username)+";f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()");
 await wait("location.pathname!=='/login'&&document.readyState==='complete'");
 await nav('/admin');const admin=await info();check('admin keeps full-width layout and no background',admin.shell.width===admin.viewport&&admin.header.width===admin.viewport&&admin.canvas.length===0&&await ev("document.documentElement.dataset.ui==='admin'&&!document.querySelector('script[src^=\"/crowd.js\"]')"));
 check('all requested assets are local',requests.every(url=>url.startsWith(base+'/')||url.startsWith('data:')));
 check('no browser JavaScript exceptions',errors.length===0);
 console.log('Crowd browser E2E '+count+' passed');
}finally{
 if(call&&ws?.readyState===1){try{await Promise.race([call('Browser.close'),delay(1000)])}catch{}}
 ws?.close();if(proc.exitCode===null)proc.kill();await delay(400);rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
