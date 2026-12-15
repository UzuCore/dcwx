// Actual Three.js logo playback. Local fixture requires site_name=DCWX.
// --remote checks public rendering only; never authenticates against production.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {brainPalette,whiteBrainPalette} from './brand-palette.mjs';
const remote=process.argv.includes('--remote'),base=remote?'https://dcwxx.pages.dev':'http://127.0.0.1:8794';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
assert.ok(chrome,'Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-brand-relay-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
let ws,count=0;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');try{port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0])||0}catch(e){if(!['ENOENT','EBUSY','EPERM'].includes(e.code))throw e}if(!port)await delay(100)}
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[],requests=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text);else if(v.method==='Network.requestWillBeSent')requests.push(v.params.request.url)});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}const state=await ev("({path:location.pathname,reduced:matchMedia('(prefers-reduced-motion:reduce)').matches,canvas:!!document.querySelector('.dcwx-relay'),state:document.querySelector('[data-brand-relay]')?.dataset.brandState,clip:document.querySelector('.dcwx-brand')?getComputedStyle(document.querySelector('.dcwx-brand')).clipPath:null,hidden:document.hidden,controlHidden:document.querySelector('[data-brand-motion-toggle]')?.hidden,paused:localStorage.getItem('cloudboard.public.brand-motion')})");throw Error('Browser condition failed: '+expression+' '+JSON.stringify(state)+' errors '+JSON.stringify(errors))};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 const width=async(n,ratio=1)=>{await call('Emulation.setDeviceMetricsOverride',{width:n,height:780,deviceScaleFactor:ratio,mobile:false});await wait('innerWidth==='+n)};
await call('Page.enable');await call('Runtime.enable');await call('Network.enable');
 const motion=value=>call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
 const ready="document.querySelector('[data-brand-relay]')?.dataset.brandState==='ready'&&!!document.querySelector('.dcwx-relay')";
 const staticLogo="!document.querySelector('.dcwx-relay')&&getComputedStyle(document.querySelector('.dcwx-brand')).clipPath==='none'";
 const imageHash=()=>ev("document.querySelector('.dcwx-relay')?.toDataURL()");
 const sharedRequests=()=>requests.filter(u=>/\/(?:cb-static\/crowd-3d-[a-f0-9]{24}\.js|crowd-3d\.js\?)/.test(u));
 const screenshot=async name=>{const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});if(!remote)writeFileSync('.wrangler/e2e/ui-brand-'+name+'.png',Buffer.from(shot.data,'base64'))};
 await motion('reduce');await width(390);await nav('/');
 await delay(350);
 check('reduced motion starts with the matching 3D poster and no 3D network request',await ev(staticLogo)&&sharedRequests().length===0&&await ev("document.querySelector('.dcwx-brand').complete&&document.querySelector('.dcwx-brand').naturalWidth===544&&document.querySelector('.dcwx-brand').src.includes('dcwx-brand-poster')"));
 check('original logo remains an accessible home link',await ev("document.querySelector('.dcwx-brand').alt==='DCWX'&&document.querySelector('.dcwx-brand').closest('a').getAttribute('href')==='/'"));
 await motion('no-preference');await wait(ready);
 check('real WebGL brain is playing',await ev("!!document.querySelector('.dcwx-relay').getContext('webgl2')"));
 const a=await imageHash();await delay(450);check('3D brain pixels change while playing',a!==await imageHash());
 const inspect=()=>ev("(()=>{const a=document.querySelector('[data-brand-relay]'),i=a.querySelector('img'),c=a.querySelector('canvas'),r=i.getBoundingClientRect(),g=c.getBoundingClientRect(),b=a.closest('a').getBoundingClientRect();return {ok:r.width>0&&r.height>0&&Math.abs(g.left-r.left)<1&&Math.abs(g.top-r.top)<1&&Math.abs(g.width-r.width*193/544)<1&&Math.abs(g.height-r.height)<1&&Math.abs(r.width/r.height-544/179)<.02&&c.width<=386&&c.height<=358&&c.width>=1&&getComputedStyle(c).pointerEvents==='none'&&getComputedStyle(i).clipPath!=='none'&&document.documentElement.scrollWidth<=innerWidth+1&&b.left>=-1&&b.right<=innerWidth+1,canvas:[c.width,c.height],logo:[r.width,r.height]}})()");
 for(const n of [320,390,768,1024,1366,1920]){
  await width(n,n===390?2:1);await wait(ready);await delay(220);
  const result=await inspect();check('logo layout and bounded canvas '+n+'px '+JSON.stringify(result),result.ok);
  if(n===390)await screenshot('light-390');
 }
 check('crowd and logo share a single module request',new Set(sharedRequests()).size===1&&sharedRequests().length===1);
 await width(390,2);await delay(250);
 const word=()=>ev("(()=>{const i=document.querySelector('.dcwx-brand'),r=i.getBoundingClientRect(),c=document.querySelector('.dcwx-relay').getBoundingClientRect();return {src:i.src,x:r.x,y:r.y,w:r.width,h:r.height,clip:getComputedStyle(i).clipPath,transform:getComputedStyle(i).transform,nonoverlap:c.right<=r.left+r.width*.355+1}})()");
 const firstWord=await word(),firstBrain=await imageHash();await delay(500);
 check('original SVG wordmark remains fixed while brain pixels move',firstWord.nonoverlap&&JSON.stringify(firstWord)===JSON.stringify(await word())&&firstBrain!==await imageHash());
 await ev("document.querySelector('#cb-appearance').click()");await wait("document.documentElement.dataset.mode==='dark'");
 check('dark mode preserves active 3D logo',(await inspect()).ok);await screenshot('dark-390');
 // Deterministic comparison of actual selected geometry, not a CSS rotation.
 const sceneInfo=await ev("(async()=>{const path=performance.getEntriesByType('resource').find(r=>/\\/cb-static\\/crowd-3d-[a-f0-9]{24}\\.js/.test(r.name))?.name;if(!path)throw Error('Shared module not found');const mod=await import(path),svg=await (await fetch(document.querySelector('[data-brand-relay]').dataset.brandSource)).text(),s=await mod.createRelayScene(svg,2);try{const p0=s.draw(0).toDataURL(),p1=s.draw(.37).toDataURL(),end=s.draw(1).toDataURL();const poster=await (await fetch(document.querySelector('.dcwx-brand').src)).text();const embedded=new DOMParser().parseFromString(poster,'image/svg+xml').querySelector('image').getAttribute('href');const image=new Image();image.src=embedded;await image.decode();const c=document.createElement('canvas');c.width=s.canvas.width;c.height=s.canvas.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const a=ctx.getImageData(0,0,c.width,c.height).data;ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(s.draw(0),0,0);const b=ctx.getImageData(0,0,c.width,c.height).data;let delta=0;for(let i=0;i<a.length;i++)delta+=Math.abs(a[i]-b[i]);return {loop:p0===end,moves:p0!==p1,depths:s.depths,period:s.periodMs,revision:s.revision,dimensions:[s.canvas.width,s.canvas.height],posterPixelMeanDifference:delta/a.length}}finally{s.dispose()}})()");
 check('selected 3.8s volumetric scene loops exactly '+JSON.stringify(sceneInfo),sceneInfo.loop&&sceneInfo.moves&&sceneInfo.period===3800&&sceneInfo.revision==='187'&&sceneInfo.depths.every(n=>n>80));
 check('initial poster matches actual first frame',sceneInfo.posterPixelMeanDifference<.7);
 const palettes=await ev("(async()=>{const path=performance.getEntriesByType('resource').find(r=>/\\/cb-static\\/crowd-3d-[a-f0-9]{24}\\.js/.test(r.name)).name;const mod=await import(path),svg=await(await fetch(document.querySelector('[data-brand-relay]').dataset.brandSource)).text(),s=await mod.createRelayScene(svg,2);try{return [0,.25,.5,.75].map(p=>("+brainPalette.toString()+")(s.draw(p)))}finally{s.dispose()}})()");
 check('white brain surface, black outlines and yellow cores throughout the loop '+JSON.stringify(palettes),palettes.every(whiteBrainPalette));
 await ev("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
 await delay(100);const hidden=await imageHash();await delay(400);check('hidden tab stops rendering',hidden===await imageHash());
 await ev("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");await delay(350);check('visible tab resumes animation',hidden!==await imageHash());
 await ev("(()=>{const spacer=document.createElement('div');spacer.id='brand-qa-spacer';spacer.style.height='150vh';document.querySelector('main').append(spacer);scrollTo(0,document.documentElement.scrollHeight)})()");
 await wait("document.querySelector('[data-brand-relay]').getBoundingClientRect().bottom<=0");await delay(250);const offscreen=await imageHash();await delay(400);
 check('offscreen logo stops rendering',offscreen===await imageHash());
 await ev("scrollTo(0,0)");await delay(400);check('scrolling back resumes rendering',offscreen!==await imageHash());
 await ev("document.querySelector('#brand-qa-spacer').remove();document.querySelector('[data-brand-motion-toggle]').click();scrollTo(0,0)");
 await wait(staticLogo);check('footer pause restores matching static poster',await ev("localStorage.getItem('cloudboard.public.brand-motion')==='1'"));
 await nav('/board/free');await delay(350);check('pause persists across pages',await ev(staticLogo));
 await ev("document.querySelector('[data-brand-motion-toggle]').click();scrollTo(0,0)");await wait(ready);
 check('footer resume restores 3D motion',await ev(ready));
 await motion('reduce');await wait("matchMedia('(prefers-reduced-motion:reduce)').matches");await wait(staticLogo);check('changing motion preference releases logo WebGL',await ev(staticLogo));
 await motion('no-preference');await wait(ready);
 await ev("document.querySelector('.dcwx-relay').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()");
 await wait(staticLogo);check('WebGL context loss restores intact original logo',await ev("document.querySelector('.dcwx-brand').complete&&document.querySelector('[data-brand-motion-toggle]').hidden"));
 if(!remote){
  const credentials=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
  await nav('/login');
  await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(credentials.username)+";f.elements.password.value="+JSON.stringify(credentials.password)+";f.requestSubmit();return true})()");
  await wait("location.pathname==='/admin'&&document.readyState==='complete'");
  check('administrator console stays unchanged',await ev("!document.querySelector('[data-brand-relay],.dcwx-relay,[data-brand-motion-toggle]')&&!!document.querySelector('.brand-mark')"));
  await nav('/');await wait(ready);check('authenticated public header also animates',await ev(ready));
 }
 check('no uncaught browser exceptions',errors.length===0);
 console.log('Brand relay browser '+count+' passed');
}finally{
 ws?.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}
 rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
