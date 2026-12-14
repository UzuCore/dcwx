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
 const motion=value=>call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
 const info=()=>ev("(()=>{const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height}};const shell=document.querySelector('.shell'),header=document.querySelector('header'),footer=document.querySelector('footer'),layer=document.querySelector('.public-crowd'),gl=document.querySelector('[data-crowd-webgl]');return {viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,shell:rect(shell),header:rect(header),nav:rect(header.querySelector('nav')),main:rect(document.querySelector('main')),footer:rect(footer),layer:layer&&getComputedStyle(layer).display,renderer:layer?.dataset.crowdRenderer,gl:gl&&({...rect(gl),pixels:gl.width*gl.height,events:getComputedStyle(gl).pointerEvents}),scissors:window.__cbScissors,canvas:[...document.querySelectorAll('[data-crowd-side]')].map(c=>({...rect(c),pixels:c.width*c.height,events:getComputedStyle(c).pointerEvents})),toggle:document.querySelector('[data-crowd-toggle]')?.hidden}})()");
 const aligned=m=>[m.header,m.nav,m.shell,m.footer].every(r=>r&&Math.abs(r.left-m.main.left)<1&&Math.abs(r.right-m.main.right)<1);
 const shot=async clip=>(await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,clip})).data;
 const gutterShots=async()=>{const m=await info(),h=m.gl.height;return [await shot({x:0,y:0,width:Math.floor(m.shell.left)-2,height:h,scale:1}),await shot({x:Math.ceil(m.shell.right)+2,y:0,width:m.viewport-Math.ceil(m.shell.right)-2,height:h,scale:1})]};
 const frames=async()=>JSON.stringify(await gutterShots());
 const nonempty=async()=>{const images=await gutterShots();return await ev("(async()=>{for(const data of "+JSON.stringify(images)+"){const i=new Image();i.src='data:image/png;base64,'+data;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;for(let p=0;p<d.length;p+=4)if(Math.abs(d[p]-244)+Math.abs(d[p+1]-243)+Math.abs(d[p+2]-239)>45)n++;if(n<120||n>d.length/4*.2)return false}return true})()")};
 const ready3d="document.querySelector('.public-crowd')?.dataset.crowdRenderer==='three'&&document.querySelector('[data-crowd-webgl]')?.width>1";
 const released="!document.querySelector('[data-crowd-webgl],[data-crowd-header-atlas],[data-crowd-header]')&&[...document.querySelectorAll('[data-crowd-side]')].every(c=>c.width===1&&c.height===1)";
 const capture=async name=>{if(process.env.CB_CROWD_CAPTURE){const r=await call('Page.captureScreenshot',{format:'jpeg',quality:70});writeFileSync(join(process.env.CB_CROWD_CAPTURE,name+'.jpg'),Buffer.from(r.data,'base64'))}};
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');
 await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.__cbScissors=[];window.__cbHeaderCopies=0;const s=WebGL2RenderingContext.prototype.scissor;WebGL2RenderingContext.prototype.scissor=function(x,y,w,h){window.__cbScissors.push([x,y,w,h]);if(window.__cbScissors.length>16)window.__cbScissors.shift();return s.call(this,x,y,w,h)};const draw=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(...args){if(this.canvas.hasAttribute('data-crowd-header-atlas'))window.__cbHeaderCopies++;return draw.apply(this,args)};"});
 await width(1920);await motion('no-preference');
 await nav('/');await wait(ready3d);
 const centered=await info();
 check('1920 centered header, shell and footer',centered.shell.width===1180&&centered.header.width===1180&&centered.footer.width===1180&&Math.abs(centered.shell.left-(centered.viewport-centered.shell.width)/2)<1);
 check('home header, menu bar and view panel have identical horizontal bounds',aligned(centered));
 check('one WebGL2 canvas, fallback released, no pointer events',centered.renderer==='three'&&centered.gl&&centered.gl.events==='none'&&centered.canvas.every(c=>c.pixels===1&&c.width===0)&&centered.gl.pixels<=1910000&&centered.scroll===centered.viewport);
 check('renderer scissor confines both gutters',centered.scissors.some(([x,y,w])=>x===0&&w<=centered.shell.left+1&&w>0)&&centered.scissors.some(([x,y,w])=>x>=centered.shell.right-1&&w>0));
 check('original 3D walkers rendered on both sides',await nonempty());
 // The header shares the existing context but its display surface is native
 // document content. Check the scratch scissor rectangles and copied pixels.
 const topRegions=()=>ev("(()=>{const h=document.querySelector('header').getBoundingClientRect(),b=document.querySelector('header .brand').getBoundingClientRect(),a=document.querySelector('header .account').getBoundingClientRect(),n=document.querySelector('header nav').getBoundingClientRect(),y=Math.ceil(Math.max(h.top,b.top+4)),bottom=Math.floor(Math.min(b.bottom-4,n.top-8));return [[h.left+8,b.left-12],[b.right+12,Math.min(h.right-8,a.left-12)]].map(([l,r])=>({x:Math.ceil(l),y,width:Math.max(0,Math.floor(r)-Math.ceil(l)),height:Math.max(0,bottom-y)})).filter(r=>r.width>=100&&r.height>=88)})()");
 const headerRects=await topRegions();
 check('two free header walking rectangles',headerRects.length===2);
 const hasScissors=async()=>{const m=await info(),r=await topRegions(),a=await ev("(()=>{const c=document.querySelector('[data-crowd-header-atlas]');if(!c)return null;const b=c.getBoundingClientRect();return {x:b.left,y:b.top,width:c.width,height:c.height}})()");return !!a&&r.every(v=>m.scissors.some(([x,y,w,h])=>Math.abs(x-(Math.floor(m.shell.left)+v.x-a.x))<=1&&Math.abs(y-(m.gl.height-(v.y-a.y)-v.height))<=1&&Math.abs(w-v.width)<=1&&Math.abs(h-v.height)<=1))};
 await wait(ready3d);check('shared 3D context renders header gaps to the document canvas',await hasScissors());
 check('header atlas has no pixels across the logo or other excluded areas',await ev("(()=>{const c=document.querySelector('[data-crowd-header-atlas]'),r=c.getBoundingClientRect(),b=document.querySelector('.brand').getBoundingClientRect(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let count=0;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){if(!d[(y*c.width+x)*4+3])continue;count++;const px=r.left+x*r.width/c.width;if(px>b.left+1&&px<b.right-1)return false}return count>200&&c.closest('.header-inner')&&getComputedStyle(c).pointerEvents==='none'})()"));
 const headerShots=async()=>{const images=[];for(const r of await topRegions())images.push(await shot({...r,scale:1}));return images};
 const headerPixels=async()=>ev("(async()=>{const images="+JSON.stringify(await headerShots())+";return Promise.all(images.map(async data=>{const i=new Image();i.src='data:image/png;base64,'+data;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;for(let p=0;p<d.length;p+=4)if(Math.abs(d[p]-244)+Math.abs(d[p+1]-243)+Math.abs(d[p+2]-239)>45)n++;return n}))})()");
 check('characters visibly rendered in both header gaps',(await headerPixels()).every(n=>n>100));
 const topBefore=await headerShots();await delay(500);const awaitedTop=await headerShots();check('header walkers actually move',topBefore.some((s,i)=>s!==awaitedTop[i]));
 const shirtPixels=async()=>{
  const images=await gutterShots();
  return await ev("(async()=>{for(const data of "+JSON.stringify(images)+"){const i=new Image();i.src='data:image/png;base64,'+data;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;for(let p=0;p<d.length;p+=4){const r=d[p],g=d[p+1],b=d[p+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b);if(hi-lo<18&&hi<85)n++;}if(n<70)return false}return true})()");
 };
 check('black clothing is rendered in both gutters',await shirtPixels());
 const f=await frames();await delay(550);check('walking canvas changes over time',f!==await frames());
 check('decorative layer cannot intercept content clicks',await ev("document.elementFromPoint(80,400)?.tagName!=='CANVAS'&&document.elementFromPoint(innerWidth/2,150)?.tagName!=='CANVAS'"));
 await capture('desktop-1920');
 await ev("document.querySelector('[data-crowd-toggle]').click()");
 await delay(100);const stopped=await frames();await delay(300);check('pause stops canvas rendering',stopped===await frames());
 const stoppedHeader=await headerShots();await delay(300);check('pause also stops header walkers',JSON.stringify(stoppedHeader)===JSON.stringify(await headerShots()));
 const savedHeader=await ev("JSON.parse(sessionStorage.getItem('cb-crowd-header-v1'))");
 check('header walker state stored independently',savedHeader.length===2&&savedHeader.every(r=>r.length>=1&&r.length<=4&&r.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.phase))));
 const saved=await ev("JSON.parse(sessionStorage.getItem('cb-crowd-state-v1'))");
 check('per-tab state contains black shirts, caps and poses',saved.length===2&&saved.every(rows=>rows.length>=2&&rows.some(p=>p.shirt===0)&&rows.some(p=>p.color===1)&&rows.every(p=>(p.shirt===null||p.shirt===0)&&Number.isFinite(p.x)&&Number.isFinite(p.phase)&&Number.isFinite(p.heading))));
 const shadowImages=await gutterShots();
 const shadowCount=await ev("(async()=>{const images="+JSON.stringify(shadowImages)+",rows="+JSON.stringify(saved)+",out=[];for(let side=0;side<2;side++){const i=new Image();i.src='data:image/png;base64,'+images[side];await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const g=c.getContext('2d');g.drawImage(i,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;for(const p of rows[side]){const x=p.x*(c.width+2)-(side?2:0),y=p.y*c.height;for(let dy=-3;dy<=13;dy++)for(let dx=11;dx<=30;dx++){const px=Math.round(x+dx*p.scale),py=Math.round(y+dy*p.scale);if(px<0||px>=c.width||py<0||py>=c.height)continue;const k=(py*c.width+px)*4,r=d[k],g=d[k+1],b=d[k+2];if(r>=208&&r<=239&&Math.abs((g-r)+1)<=3&&Math.abs((b-r)+5)<=4)n++}}out.push(n)}return out})()");
 check('pale directional ground shadows are visible beside both crowds',shadowCount.every(n=>n>15));
 await nav('/board/free');await wait(ready3d);const persisted=await frames();await delay(300);check('pause persists across public pages',persisted===await frames()&&await ev("localStorage.getItem('cb-crowd-paused')==='1'"));
 check('board list matches menu edges',aligned(await info()));
 check('desktop navigation search and list-first board structure',await ev("(()=>{const h=document.querySelector('.header-search'),list=document.querySelector('.community-table'),filters=document.querySelector('.board-search-panel');return !h&&!!document.querySelector('nav a[href=\"/search\"]')&&list.getBoundingClientRect().bottom<filters.getBoundingClientRect().top&&list.querySelectorAll('.pinned-row').length===3&&!!document.querySelector('.board-sort a[aria-current=page]')})()"));
 check('paused header walkers persist across navigation',await ev("JSON.stringify(JSON.parse(sessionStorage.getItem('cb-crowd-header-v1')))")===JSON.stringify(savedHeader));
 const nativeScrollTest=()=>ev("(()=>{const c=document.querySelector('[data-crowd-header-atlas]'),b=document.querySelector('.brand'),r=()=>c.getBoundingClientRect(),rel=()=>r().top-b.getBoundingClientRect().top,pixels=c.toDataURL(),top=rel(),copies=window.__cbHeaderCopies,wh=[c.width,c.height];let error=0;for(const s of [1,5,11,17,24,39,60,43,21,7,0]){window.scrollTo(0,s);error=Math.max(error,Math.abs(rel()-top));if(c.width!==wh[0]||c.height!==wh[1])return null}return {error,copies:window.__cbHeaderCopies-copies,same:pixels===c.toDataURL()}})()");
 const scrollResult=await nativeScrollTest();
 check('header follows native scroll immediately with unchanged bitmap and no GPU redraw',scrollResult&&scrollResult.error<.1&&scrollResult.copies===0&&scrollResult.same);
 await ev("window.__cbScissors=[];window.scrollTo(0,60)");await wait("scrollY>=59");await delay(180);
 check('partial scrolling clips document header without moving its local geometry',await ev("(()=>{const c=document.querySelector('[data-crowd-header-atlas]'),r=c.getBoundingClientRect();return r.top<0&&r.bottom>0&&c.closest('.header-inner')&&r.height===parseFloat(c.style.height)})()"));
 await ev("window.scrollTo(0,300)");await wait("document.querySelector('header').getBoundingClientRect().bottom<0");await delay(180);
 const offscreenCopies=await ev('window.__cbHeaderCopies');await delay(150);
 check('offscreen header no longer copies or renders',offscreenCopies===await ev('window.__cbHeaderCopies'));
 await ev("window.scrollTo(0,0)");await wait('scrollY===0');await delay(180);
 check('returning to top restores the paused header',await hasScissors()&&(await headerPixels()).every(n=>n>100));
 await capture('board-list-desktop');
 const captureState=async()=>ev("(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));return JSON.parse(sessionStorage.getItem('cb-crowd-state-v1'))})()");
 const sameRoster=(a,b)=>a.length===b.length&&a.every((rows,side)=>rows.length===b[side].length&&rows.every((p,i)=>Object.keys(p).every(k=>p[k]===null?p[k]===b[side][i][k]:typeof p[k]==='number'&&Math.abs(p[k]-b[side][i][k])<.00001)));
 check('same walkers, position, direction and pose after page navigation',sameRoster(saved,await captureState()));
 await nav('/board/free');await wait(ready3d);
 check('reload also restores the per-tab walkers',sameRoster(saved,await captureState()));
 const legacy=await call('Page.addScriptToEvaluateOnNewDocument',{source:"try{const k='cb-crowd-state-v1',v=JSON.parse(sessionStorage.getItem(k));if(v)sessionStorage.setItem(k,JSON.stringify(v.map(a=>a.map(p=>({...p,shirt:p.shirt===null?null:3})))))}catch{}"});
 await nav('/board/free');await wait(ready3d);
 await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:legacy.identifier});
 check('legacy colored shirts migrate to black without changing positions or hats',sameRoster(saved,await captureState()));
 const postPath=await ev("[...document.querySelectorAll('main a[href^=\"/board/free/post/\"]')].find(a=>/pagination-/.test(a.textContent))?.getAttribute('href')");
 assert.match(postPath,/^\/board\/free\/post\/\d+$/);
 await nav(postPath);await wait(ready3d);
 check('post view matches menu edges and keeps crowd state',aligned(await info())&&sameRoster(saved,await captureState()));
 check('post metadata, board breadcrumb, article and discussion',await ev("!!document.querySelector('.crumb a[href=\"/board/free\"]')&&!!document.querySelector('.post-article .post-meta')&&!!document.querySelector('.post-discussion #comments')&&!!document.querySelector('.post-bottom a[href=\"/board/free\"]')"));
 await capture('post-detail-desktop');
 await ev("document.querySelector('[data-crowd-toggle]').click()");await delay(450);check('resume restarts walking',persisted!==await frames());
 await width(1366);await delay(350);const narrowDesktop=await info();check('1366 centered and clipped to gutters',narrowDesktop.shell.width===1180&&narrowDesktop.gl.width===narrowDesktop.viewport&&narrowDesktop.scissors.some(([x,y,w])=>x===0&&w<=narrowDesktop.shell.left+1&&w>0)&&narrowDesktop.scissors.some(([x,y,w])=>x>=narrowDesktop.shell.right-1&&w>0)&&narrowDesktop.scroll===narrowDesktop.viewport);await capture('desktop-1366');
 for(const n of [1280,1024,768,390,320]){await width(n);await wait(released);const m=await info();check('responsive '+n+'px: aligned menu and view, no crowd or page overflow',aligned(m)&&m.layer==='none'&&m.toggle&&!m.gl&&m.canvas.every(c=>c.pixels===1)&&m.scroll<=m.viewport+1&&m.shell.width<=m.viewport+1&&Math.abs(m.shell.left-(m.viewport-m.shell.width)/2)<1)}
 await capture('mobile-320');
 const crowdRequests=()=>requests.filter(u=>u.includes('/crowd.js?')||u.includes('/crowd-3d.js')||u.includes('/cb-static/crowd-')).length;
 const previousRequests=crowdRequests();await nav('/');await delay(200);check('mobile navigation fetches neither crowd controller nor Three.js',crowdRequests()===previousRequests);
 await width(1920,1080,2);await wait(ready3d);const retina=await info();check('high DPI total canvas pixel budget',retina.gl.pixels+await ev("(()=>{const c=document.querySelector('[data-crowd-header-atlas]');return c?c.width*c.height:0})()")<=1910000);
 check('widening a mobile page loads the crowd controller',crowdRequests()>previousRequests);
 await motion('reduce');await wait("matchMedia('(prefers-reduced-motion:reduce)').matches&&getComputedStyle(document.querySelector('.public-crowd')).display==='none'&&document.querySelector('[data-crowd-toggle]').hidden&&"+released);const reduce=await info();check('reduced-motion disables and releases WebGL context',reduce.layer==='none'&&reduce.toggle&&!reduce.gl&&reduce.canvas.every(c=>c.pixels===1));
 await motion('no-preference');await wait(ready3d);await width(1920);await delay(300);
 await ev("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
 await delay(100);const hidden=await frames();await delay(300);check('hidden-tab event stops rendering',hidden===await frames());
 await ev("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
 await delay(450);check('visible-tab event resumes rendering',hidden!==await frames());
 // Simulate a resize while hidden, with its scheduled rAF never running.
 await ev("Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))");
 await width(1600,840);await wait("innerWidth===1600&&innerHeight===840");await delay(200);
 await ev("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))");
 await wait(ready3d+"&&(()=>{const c=document.querySelector('[data-crowd-webgl]'),r=c.parentElement.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,1.25,Math.sqrt(1900000/(Math.floor(r.width)*Math.floor(r.height))));return Math.abs(c.width-Math.floor(r.width)*ratio)<=1&&Math.abs(c.height-Math.floor(r.height)*ratio)<=1})()");
 const resumed=await info();
 check('hidden resize is reconciled before rendering resumes',Math.abs(resumed.gl.width-resumed.viewport)<=1&&resumed.gl.height===840&&resumed.scissors.some(([x,y,w])=>x===0&&w>0&&w<=resumed.shell.left+1));
 await width(1920);await delay(350);
 // Seed nearby walkers for a deterministic conversation fixture. All other
 // visual tests above use the ordinary randomized roster.
 const headerSeed=JSON.stringify(headerRects.map(r=>({w:r.width,h:r.height})));
 const conversationSeed=await call('Page.addScriptToEvaluateOnNewDocument',{source:"Math.random=()=>.1;try{const k='cb-crowd-state-v1',v=JSON.parse(sessionStorage.getItem(k));if(v){for(const a of v){a.forEach((p,i)=>{p.x=i<4?.45+(i%2)*.065:.77;p.y=i<2?.5:i===2?.465:i===3?.535:.07+(i-4)*.036;p.angle=i===0?0:i===1?Math.PI:i===2?Math.PI/2:i===3?-Math.PI/2:0;p.heading=p.angle;p.speed=18;p.amount=1;p.rest=0;p.until=8})}sessionStorage.setItem(k,JSON.stringify(v))}const hk='cb-crowd-header-v1',hv=JSON.parse(sessionStorage.getItem(hk));if(hv){const rects="+headerSeed+";hv.forEach((a,j)=>a.forEach((p,i)=>{p.x=.5+(i===0?-12:i===1?12:80)/rects[j].w;p.y=(rects[j].h-24)/rects[j].h;p.angle=i===0?0:Math.PI;p.heading=p.angle;p.speed=18;p.amount=1;p.rest=0;p.until=8}));sessionStorage.setItem(hk,JSON.stringify(hv))}}catch{}"});
 await nav('/');await wait(ready3d);
 await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:conversationSeed.identifier});
 const bubbleQuery=".crowd-talk-area[data-crowd-talk-area=left] .crowd-talk:not([hidden])";
 const bubbleState=()=>ev("(()=>{const b=document.querySelector("+JSON.stringify(bubbleQuery)+");if(!b)return null;const r=b.getBoundingClientRect(),a=b.parentElement.getBoundingClientRect();return {dots:+b.dataset.dots,speaker:b.dataset.speaker,visible:[...b.children].filter(s=>getComputedStyle(s).visibility!=='hidden').length,inside:r.left>=a.left&&r.right<=a.right&&r.top>=a.top&&r.bottom<=a.bottom,events:getComputedStyle(b).pointerEvents}})()");
 await wait("!!document.querySelector("+JSON.stringify(bubbleQuery)+")");
 const headerBubble=".crowd-talk-area[data-crowd-talk-area^=header-]:not([hidden]) .crowd-talk:not([hidden])";
 await wait("document.querySelectorAll("+JSON.stringify(headerBubble)+").length===2");
 check('both header pairs converse inside the free rectangles',await ev("(()=>[...document.querySelectorAll("+JSON.stringify(headerBubble)+")].every(b=>{const r=b.getBoundingClientRect(),a=b.parentElement.getBoundingClientRect(),logo=document.querySelector('.brand').getBoundingClientRect();return r.left>=a.left&&r.right<=a.right&&r.top>=a.top&&r.bottom<=a.bottom&&(r.right<=logo.left||r.left>=logo.right)&&getComputedStyle(b).pointerEvents==='none'}))()"));
 const headerDialogue=()=>ev("JSON.stringify([...document.querySelectorAll("+JSON.stringify(headerBubble)+")].map(b=>[b.dataset.dots,b.dataset.speaker,b.style.transform]))");
 await wait("document.querySelector("+JSON.stringify(bubbleQuery)+")?.dataset.members==='4'");
 check('new nearby walkers join the existing group of four',await ev("document.querySelector("+JSON.stringify(bubbleQuery)+")?.dataset.members==='4'"));
 const stages=new Set(),speakers=new Set(),end=Date.now()+24000;
 while(Date.now()<end){const b=await bubbleState();if(!b)break;assert.equal(b.visible,b.dots);assert.ok(b.inside&&b.events==='none');stages.add(b.dots);speakers.add(b.speaker);if(stages.size===3&&speakers.size===4)break;await delay(75)}
 check('nearby walkers alternate speech bubbles with one two three dots',stages.size===3&&speakers.size===4);
 await capture('conversation-1920');
 await ev("document.querySelector('[data-crowd-toggle]').click()");
 const stillBubble=await bubbleState(),stillHeader=await headerDialogue();await delay(350);check('speech bubble animation pauses with crowd',JSON.stringify(stillBubble)===JSON.stringify(await bubbleState()));
 check('header speech pauses too',stillHeader===await headerDialogue());
 await ev("document.querySelector('[data-crowd-toggle]').click()");
 await wait("!document.querySelector("+JSON.stringify(bubbleQuery)+")");
 check('speech bubble clears after conversation',!await bubbleState());
 const overlapSeed=await call('Page.addScriptToEvaluateOnNewDocument',{source:"try{const k='cb-crowd-state-v1',v=JSON.parse(sessionStorage.getItem(k));if(v){for(const a of v){a.forEach((p,i)=>{p.x=i<2?.45:.77;p.y=i<2?.5:.08+i*.06;p.angle=0;p.heading=0;p.speed=18;p.amount=0;p.rest=2.8;p.until=8})}sessionStorage.setItem(k,JSON.stringify(v))}}catch{}"});
 await nav('/');await wait(ready3d);
 await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:overlapSeed.identifier});
 let separation=0;
 for(let i=0;i<8&&separation<10;i++){
  // Capture after a sustained interval; rapid stop/resume polling
  // would starve the software GPU's animation ticks.
  await delay(900);
  const [a,b]=(await captureState())[0],m=await info();
  separation=Math.hypot((a.x-b.x)*m.shell.left,(a.y-b.y)*m.gl.height/.72);
 }
 check('coincident resting walkers separate without teleporting or blocking conversation ('+separation.toFixed(1)+'px)',separation>=10&&separation<=35);
 await ev("document.querySelector('[data-crowd-webgl]').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()");
 await wait("document.querySelector('.public-crowd')?.dataset.crowdRenderer==='2d'&&!document.querySelector('[data-crowd-webgl]')&&document.querySelector('[data-crowd-side]').width>1");
 check('context loss gracefully uses 2D fallback',await ev("(()=>[...document.querySelectorAll('[data-crowd-side]')].every(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return d.some((v,i)=>i%4===3&&v>0)}))()"));
 check('fallback retains exactly one clipped overlay per walking region',await ev("document.querySelectorAll('.crowd-talk-area').length===4&&document.querySelectorAll('.crowd-talk').length===6"));
 check('2D fallback renders header walkers in bounded canvases',await ev("(()=>{const cs=[...document.querySelectorAll('canvas[data-crowd-header]')],h=document.querySelector('header'),b=h.querySelector('.brand').getBoundingClientRect(),a=h.querySelector('.account').getBoundingClientRect(),n=h.querySelector('nav').getBoundingClientRect();return cs.length===2&&cs.every(c=>{const r=c.getBoundingClientRect(),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return r.bottom<=n.top&&r.top>=b.top&&getComputedStyle(c).pointerEvents==='none'&&(r.right<=b.left||r.left>=b.right&&r.right<=a.left)&&d.some((v,i)=>i%4===3&&v>0)})})()"));
 check('2D fallback header follows native scrolling without recreating canvases',await ev("(()=>{const cs=[...document.querySelectorAll('[data-crowd-header]')],b=document.querySelector('.brand'),rel=c=>c.getBoundingClientRect().top-b.getBoundingClientRect().top,offsets=cs.map(rel);let ok=true;for(const y of [1,11,25,45,60,0]){scrollTo(0,y);ok&&=cs.every((c,i)=>c.isConnected&&Math.abs(rel(c)-offsets[i])<.1&&c.closest('.header-inner'))}return ok})()"));
 const mode=()=>ev("document.documentElement.dataset.mode");
 const toggle=()=>ev("document.querySelector('#cb-appearance').click()");
 const palette=wanted=>"document.documentElement.dataset.mode==="+JSON.stringify(wanted)+"&&getComputedStyle(document.documentElement).colorScheme==="+JSON.stringify(wanted)+"&&getComputedStyle(document.body).backgroundColor==="+JSON.stringify(wanted==='light'?'rgb(244, 243, 239)':'rgb(34, 33, 30)')+"&&getComputedStyle(document.querySelector('main')).backgroundColor==="+JSON.stringify(wanted==='light'?'rgb(255, 253, 248)':'rgb(43, 42, 38)')+"&&!document.querySelector('#cb-appearance').hidden";
 check('guest uses paper light palette',await ev(palette('light')));
 await nav('/');await wait(ready3d);
 await ev("window.__themeCanvas=document.querySelector('[data-crowd-webgl]')");
 await toggle();
 check('dark mode keeps the existing 3D canvas',await ev(palette('dark')+"&&window.__themeCanvas===document.querySelector('[data-crowd-webgl]')&&localStorage.getItem('cloudboard.public.appearance')==='dark'"));
 await capture('public-dark-1920');
 await nav('/board/free');check('dark preference persists across public pages',await ev(palette('dark')));
 for(const wanted of ['dark','light']){
  if(await mode()!==wanted)await toggle();
  for(const size of [320,390,768,1366]){
   await width(size);await wait('innerWidth==='+size);
   for(const path of ['/','/board/free','/search','/polls','/login']){
    await nav(path);
    const valid=await ev("(()=>{const d=document.documentElement,m=document.querySelector('main').getBoundingClientRect(),h=document.querySelector('header').getBoundingClientRect(),b=document.querySelector('#cb-appearance').getBoundingClientRect(),auth=document.querySelector('.shell.narrow');return ("+palette(wanted)+")&&d.scrollWidth<=d.clientWidth+1&&m.left>=-1&&m.right<=d.clientWidth+1&&b.left>=0&&b.right<=d.clientWidth+1&&b.width>=30&&(auth||Math.abs(h.left-m.left)<1&&Math.abs(h.right-m.right)<1)&&[...document.querySelectorAll('.card,.home-feed-panel')].every(c=>getComputedStyle(c).backgroundColor!=="+JSON.stringify(wanted==='dark'?'rgb(255, 255, 255)':'rgb(28, 34, 44)')+")})()");
    check(wanted+' '+size+'px '+path,valid);
    if(path==='/'){
     check('board recent grid fits, links and no redundant directory '+wanted+' '+size,await ev("(()=>{const grid=document.querySelector('.board-recent-grid'),section=grid?.closest('.board-recent-feed'),feed=document.querySelector('.home-feed:not(.board-recent-grid)');if(!grid||!feed)return false;const r=grid.getBoundingClientRect(),panels=[...grid.querySelectorAll('[data-board-recent]')];return panels.length>=2&&!document.querySelector('.board-directory,.directory-item')&&section.getBoundingClientRect().top>=feed.getBoundingClientRect().bottom&&getComputedStyle(grid).gridTemplateColumns.split(' ').length===(innerWidth<=640?1:2)&&panels.every(p=>{const b=p.getBoundingClientRect(),url='/board/'+p.dataset.boardRecent;return b.left>=r.left-1&&b.right<=r.right+1&&p.querySelector('.feed-heading h2 a')?.getAttribute('href')===url&&p.querySelector('.board-recent-more')?.getAttribute('href')===url&&[...p.querySelectorAll('.feed-title')].every(a=>a.getAttribute('href').startsWith(url+'/post/')&&a.getBoundingClientRect().right<=b.right+1)})})()"));
     check('centered borderless header without quick search '+wanted+' '+size,await ev("(()=>{const h=document.querySelector('header'),b=h.querySelector('.brand').getBoundingClientRect(),r=h.getBoundingClientRect(),a=h.querySelector('.account').getBoundingClientRect(),n=h.querySelector('nav').getBoundingClientRect(),s=getComputedStyle(h),i=h.querySelector('.dcwx-brand');return !h.querySelector('.header-search')&&!!h.querySelector('nav a[href=\"/search\"]')&&Math.abs((i?b.left+b.width*369/544:(b.left+b.right)/2)-(r.left+r.right)/2)<1&&s.boxShadow==='none'&&s.borderTopWidth==='0px'&&s.borderBottomWidth==='0px'&&s.backgroundColor==='rgba(0, 0, 0, 0)'&&n.top>=b.bottom-1&&b.left>=r.left-1&&b.right<=r.right+1&&(a.left>=b.right-1||a.bottom<=b.top+1)&&(!i||i.complete&&i.naturalWidth===544&&i.getBoundingClientRect().width>=(innerWidth>850?300:200))})()"));
     if(size<=640)check('mobile menu wraps without hidden links '+wanted+' '+size,await ev("(()=>{const n=document.querySelector('.public-nav'),r=n.getBoundingClientRect();return getComputedStyle(n).flexWrap==='wrap'&&[...n.querySelectorAll('a')].every(a=>{const b=a.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&b.top>=r.top-1&&b.bottom<=r.bottom+1&&b.height>=38})})()"));
    }
    if(size===390&&path==='/')await capture('public-'+wanted+'-390');
    if(path==='/board/free'&&size===390){
     check('mobile board row keeps title, number, author and date '+wanted,await ev("(()=>{const t=document.querySelector('.community-table'),r=t.querySelector('tbody tr'),cells=[...r.querySelectorAll('td')];return cells.length===4&&getComputedStyle(r).display==='grid'&&cells[1].getBoundingClientRect().top<cells[2].getBoundingClientRect().top&&cells.every(c=>c.getBoundingClientRect().right<=t.getBoundingClientRect().right+1)})()"));
     await capture('board-'+wanted+'-390');
    }
   }
  }
 }
 await ev("localStorage.setItem('cloudboard.admin.appearance','dark');dispatchEvent(new StorageEvent('storage',{key:'cloudboard.admin.appearance',newValue:'dark'}))");
 check('admin preference does not affect public mode',await ev(palette('light')));
 await ev("localStorage.setItem('cloudboard.public.appearance','dark');dispatchEvent(new StorageEvent('storage',{key:'cloudboard.public.appearance',newValue:'dark'}))");
 check('public storage event updates visible theme',await ev(palette('dark')));
 await width(1920);await nav('/login');check('login contains no crowd assets or layer',await ev("!document.querySelector('[data-crowd-side]')&&!document.querySelector('script[src^=\"/crowd.js\"],script[src^=\"/cb-static/crowd-\"]')"));
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(creds.username)+";f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()");
 await wait("location.pathname!=='/login'&&document.readyState==='complete'");
 // Administrator sign-in redirects to the independent admin console.
 await nav('/board/free');check('signed-in public dark mode persists',await ev(palette('dark')));
 await width(320);await wait('innerWidth===320');
 await ev("document.querySelector('.account-trigger').click()");
 check('signed-in mobile account menu is fully reachable',await ev("(()=>{const d=document.documentElement,r=document.querySelector('.account-panel').getBoundingClientRect();return document.querySelector('.account-menu').open&&r.left>=0&&r.right<=d.clientWidth+1&&r.height>0&&d.scrollWidth<=d.clientWidth+1})()"));
 await capture('mobile-account-320');
 await width(1920);
 await nav('/admin');const admin=await info();check('admin keeps full-width layout and no background',admin.shell.width===admin.viewport&&admin.header.width===admin.viewport&&admin.canvas.length===0&&await ev("document.documentElement.dataset.ui==='admin'&&!document.querySelector('script[src^=\"/crowd.js\"],script[src^=\"/cb-static/crowd-\"]')"));
 check('admin remains independently dark',await ev("document.documentElement.dataset.mode==='dark'"));
 await toggle();await width(1366);await nav('/board/free/write');
 check('admin light choice does not affect public editor',await ev(palette('dark')));
 await wait("!!window.tinymce?.get('cb-post-body')?.initialized");
 const editor="tinymce.get('cb-post-body')";
 await wait("getComputedStyle("+editor+".getBody()).backgroundColor==='rgb(43, 42, 38)'");
 await ev("(()=>{const ed="+editor+";ed.setContent('<p>Unsaved theme fixture</p>');ed.undoManager.add();window.__themeEditor=ed;window.__themeHtml=ed.getContent();window.__themeUndo=ed.undoManager.hasUndo()})()");
 await toggle();
 await wait("getComputedStyle("+editor+".getBody()).backgroundColor==='rgb(255, 253, 248)'&&[...document.querySelectorAll('link[rel=stylesheet]')].some(l=>l.href.includes('/skins/ui/oxide/skin.min.css')&&l.sheet)");
 check('live editor light switch keeps unsaved content and undo',await ev(editor+"===window.__themeEditor&&"+editor+".getContent()===window.__themeHtml&&"+editor+".undoManager.hasUndo()===window.__themeUndo"));
 await toggle();
 await wait("getComputedStyle("+editor+".getBody()).backgroundColor==='rgb(43, 42, 38)'&&[...document.querySelectorAll('link[rel=stylesheet]')].some(l=>l.href.includes('/skins/ui/oxide-dark/skin.min.css')&&l.sheet)");
 check('live editor dark switch keeps unsaved content and undo',await ev(editor+"===window.__themeEditor&&"+editor+".getContent()===window.__themeHtml&&"+editor+".undoManager.hasUndo()===window.__themeUndo"));
 await capture('public-editor-dark');
 await nav('/admin');check('admin light choice persists independently',await ev("document.documentElement.dataset.mode==='light'"));
 check('all requested assets are local',requests.every(url=>url.startsWith(base+'/')||url.startsWith('data:')));
 check('no browser JavaScript exceptions',errors.length===0);
 console.log('Crowd browser E2E '+count+' passed');
}finally{
 if(call&&ws?.readyState===1){try{await Promise.race([call('Browser.close'),delay(1000)])}catch{}}
 ws?.close();if(proc.exitCode===null)proc.kill();await delay(400);rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
