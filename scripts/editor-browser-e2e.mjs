// Local browser smoke test; never targets a remote site or an existing browser profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {photoSource} from '../tests/fixtures/profile-photo.mjs';
const base='http://127.0.0.1:8794';
const candidates=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean);
const chrome=candidates.find(p=>existsSync(p));if(!chrome)throw Error('Set CHROME_PATH to a Chromium executable');
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
const profile=mkdtempSync(resolve('.wrangler/e2e/editor-browser-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--disable-default-apps','about:blank'],{stdio:'ignore'});
let ws;
try{
 const deadline=Date.now()+18000;
 let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Isolated browser startup failed');try{port=Number(readFileSync(resolve(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0])||0;}catch(error){if(!['ENOENT','EBUSY','EPERM'].includes(error.code))throw error;}if(!port)await delay(100);}
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const target=targets.find(t=>t.type==='page');assert.ok(target);
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
 let sequence=0;const pending=new Map(),errors=[],failed=[];
 ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.id){const p=pending.get(data.id);if(p){pending.delete(data.id);data.error?p.reject(Error(data.error.message)):p.resolve(data.result);}}else if(data.method==='Runtime.exceptionThrown'){errors.push(data.params.exceptionDetails.text);}else if(data.method==='Log.entryAdded'&&data.params.entry.level==='error'){errors.push(data.params.entry.text);}else if(data.method==='Network.responseReceived'&&data.params.response.url.startsWith(base)&&data.params.response.status>=400){failed.push(data.params.response.status+' '+new URL(data.params.response.url).pathname);} });
 function call(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
 async function evalJS(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
 async function waitFor(expression,ms=12000){const until=Date.now()+ms;while(Date.now()<until){try{const x=await evalJS(expression);if(x)return x;}catch{}await delay(120);}throw Error('Browser assertion timed out: '+expression+'; errors: '+JSON.stringify(errors.slice(-8))+'; HTTP: '+JSON.stringify(failed.slice(-8)));}
 async function captureUi(name){if(process.argv.includes('--capture-ui')){const r=await call('Page.captureScreenshot',{format:'jpeg',quality:80});writeFileSync(resolve('.wrangler/e2e','ui-'+name+'.jpg'),Buffer.from(r.data,'base64'));}}
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Log.enable');
 // Authenticate using only disposable local E2E credentials.
 await call('Page.navigate',{url:base+'/login'});
 await waitFor("document.querySelector('input[name=account]')!==null");
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'light');
 assert.equal(await evalJS("document.documentElement.dataset.ui"),'public');
 assert.ok(await evalJS("document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&document.querySelector('main').getBoundingClientRect().right<=innerWidth"));
 await captureUi('login-mobile');
 await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
 await evalJS("(()=>{document.querySelector('input[name=account]').value="+JSON.stringify(creds.username)+";document.querySelector('input[name=password]').value="+JSON.stringify(creds.password)+";document.querySelector('form[action=\"/login\"]').requestSubmit();return true;})()");
 await waitFor("location.pathname==='/admin'&&document.readyState==='complete'");
 if(!process.argv.includes('--editor-only')){
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'dark');
 assert.equal(await evalJS("document.documentElement.dataset.ui"),'admin');
 assert.ok(await evalJS("document.querySelector('link[href^=\"/admin.css\"],link[href^=\"/cb-static/admin-\"]')!==null&&getComputedStyle(document.body).fontFamily.includes('Pretendard')&&document.querySelectorAll('.dashboard-kpis .metric').length===4&&document.querySelector('.trend-svg')!==null&&document.querySelector('.quota-ring')!==null"));
 await call('DOM.enable');await call('CSS.enable');
 await evalJS('document.fonts.ready.then(()=>true)');
 const doc=await call('DOM.getDocument');
 const titleNode=await call('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'main h1'});
 const fontInfo=await call('CSS.getPlatformFontsForNode',{nodeId:titleNode.nodeId});
 assert.ok(fontInfo.fonts.some(f=>f.glyphCount>0));
 console.log('PASS actual admin font '+fontInfo.fonts.map(f=>f.familyName).join(', '));
 const hit=await evalJS("(()=>{const t=document.querySelector('.chart-hover .chart-hit');t.scrollIntoView({block:'center',inline:'nearest'});const r=t.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:hit.x,y:hit.y});
 await waitFor("[...document.querySelectorAll('.chart-tooltip')].some(x=>getComputedStyle(x).display==='block')");
 console.log('PASS chart date tooltip on mouse hover');
 await captureUi('admin-chart-hover');
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
 await evalJS('window.scrollTo(0,0)');
 await waitFor("!document.getElementById('cb-appearance').hidden");
 await evalJS("document.getElementById('cb-appearance').click()");
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'light');
 assert.equal(await evalJS("document.getElementById('cb-appearance').getAttribute('aria-pressed')"),'true');
 await call('Page.navigate',{url:base+'/admin/settings'});
 await waitFor("location.pathname==='/admin/settings'&&document.readyState==='complete'");
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'light');
 await captureUi('admin-light');
 await call('Page.navigate',{url:base+'/board/free'});
 await waitFor("location.pathname==='/board/free'&&document.readyState==='complete'");
 assert.ok(await evalJS("document.documentElement.dataset.ui==='public'&&!!document.querySelector('#cb-appearance')&&document.documentElement.dataset.mode==='light'&&!document.querySelector('.nav-pill,.shell aside')&&!!document.querySelector('.public-nav')&&!document.querySelector('link[href^=\"/admin.css\"],link[href^=\"/cb-static/admin-\"]')"));
 await call('Page.navigate',{url:base+'/admin'});
 await waitFor("location.pathname==='/admin'&&document.readyState==='complete'");
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'light');
 await evalJS("document.getElementById('cb-appearance').click()");
 assert.equal(await evalJS("getComputedStyle(document.documentElement).colorScheme"),'dark');
 console.log('PASS admin light/dark mode persistence and public layout isolation');
 // Verify the actual browser layout across desktop, tablet, and small mobile widths.
 for(const width of [1920,1366,1024,768,390,320]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  for(const path of ['/admin','/admin/users','/admin/boards/2','/admin/site-content/page','/admin/stats','/admin/backup','/admin/reports','/admin/moderation','/admin/posts','/admin/permissions','/admin/staff','/admin/polls','/admin/board-policy','/admin/views','/admin/password-reset','/admin/members-export','/admin/popular-search','/admin/registration-policy','/admin/profile-photos','/admin/point-expiry','/admin/thumbnails','/admin/group-access','/admin/group-access/1','/admin/staff-menus','/admin/staff-items','/staff/inquiries','/account/photo','/','/latest-comments','/polls','/board/free','/search']){
   await call('Page.navigate',{url:base+path});
   await waitFor("location.pathname==="+JSON.stringify(path)+"&&document.readyState==='complete'&&document.querySelector('main')!==null");
   const m=await evalJS("(()=>{const main=document.querySelector('main'),side=document.querySelector('.shell aside'),r=main.getBoundingClientRect(),s=side?.getBoundingClientRect(),client=document.documentElement.clientWidth;return {width:innerWidth,client,scroll:document.documentElement.scrollWidth,main:Math.round(r.width),left:r.left,right:r.right,side:!!side,sideBottom:s?.bottom??0,sideRight:s?.right??0,top:r.top,tableOverflow:[...document.querySelectorAll('.table-wrap')].every(t=>t.getBoundingClientRect().right<=client+1)}})()");
   if(path==='/admin'||path==='/admin/stats')assert.ok(await evalJS("[...document.querySelectorAll('.chart-panel,.chart-scroll')].every(t=>t.getBoundingClientRect().right<=document.documentElement.clientWidth+1)&&!!document.querySelector('.trend-svg')"),path+' chart bounds');
   assert.equal(m.width,width);assert.ok(m.scroll<=m.client+1,path+' @ '+width+' horizontal page overflow '+m.scroll);
   assert.ok(m.left>=0&&m.right<=m.client+1&&m.tableOverflow,path+' @ '+width+' out of bounds');
   if(width>=1024&&m.side){assert.ok(m.sideRight<=m.left+1);assert.ok(m.main>=width-330-width*.04,path+' desktop content too narrow');}
   if(width<=1000&&m.side){assert.ok(m.sideBottom<=m.top+1,path+' sidebar not stacked');assert.ok(m.main>=m.client-2*Math.max(12,width*.016)-3,path+' mobile content too narrow');}
   if(!m.side){
    const gutter=width<=640?8:Math.min(32,Math.max(12,width*.016));
    const expected=Math.min(1180,m.client-2*gutter);
    assert.ok(Math.abs(m.main-expected)<=2,path+' @ '+width+' public width '+m.main+' expected '+expected);
    assert.ok(Math.abs(m.left-(m.client-m.right))<=2,path+' @ '+width+' public content not centered');
   }
   console.log('PASS responsive '+width+'px '+path+' main='+m.main+' scroll='+m.scroll);
   if(width===1366&&['/admin','/board/free','/admin/boards/2'].includes(path))await captureUi(path.replaceAll('/','-').slice(1));
   if(width===390&&path==='/board/free'){
    await evalJS("document.querySelector('.account-menu summary').click()");
    assert.ok(await evalJS("(()=>{const d=document.querySelector('.account-menu'),r=d.querySelector('.account-panel').getBoundingClientRect();return d.open&&r.left>=0&&r.right<=innerWidth+1&&r.width>0})()"));
    await captureUi('account-mobile');
    await evalJS("document.querySelector('.account-menu summary').click()");
    console.log('PASS mobile account menu bounds');
   }
  }
 }
 // Exercise the same administrator form in light mode at each supported viewport.
 await call('Page.navigate',{url:base+'/admin'});
 await waitFor("location.pathname==='/admin'&&document.readyState==='complete'&&!document.getElementById('cb-appearance').hidden");
 await evalJS("document.getElementById('cb-appearance').click()");
 for(const width of [1920,1366,1024,768,390,320]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  assert.ok(await evalJS("getComputedStyle(document.documentElement).colorScheme==='light'&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&document.querySelector('main').getBoundingClientRect().right<=document.documentElement.clientWidth+1"),'light mode bounds '+width);
  assert.ok(await evalJS("[...document.querySelectorAll('.chart-panel,.chart-scroll')].every(t=>t.getBoundingClientRect().right<=document.documentElement.clientWidth+1)"));
  console.log('PASS light admin charts '+width+'px');
  if(width===1366)await captureUi('admin-light-dashboard');
 }
 await evalJS("document.getElementById('cb-appearance').click()");
 // Validate the optional homepage notice without forcing a modal or creating page overflow.
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:base+'/'});
 await waitFor("document.readyState==='complete'&&document.querySelector('dialog.site-popup')?.open");
 const popup=await evalJS("(()=>{const d=document.querySelector('dialog.site-popup'),r=d.getBoundingClientRect();return {visible:d.open,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight}})()");
 assert.ok(popup.visible&&popup.left>=0&&popup.right<=popup.width+1&&popup.top>=0&&popup.bottom<=popup.height+1);
 const popupCount=await evalJS("document.querySelectorAll('dialog.site-popup').length");
 assert.ok(popupCount>=1&&popupCount<=3);
 for(let i=0;i<popupCount;i++){
  await waitFor("document.querySelectorAll('dialog.site-popup[open]').length===1");
  assert.ok(await evalJS("(()=>{const r=document.querySelector('dialog.site-popup[open]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1})()"));
  await evalJS("document.querySelector('dialog.site-popup[open] form button').click()");
 }
 await waitFor("!document.querySelector('dialog.site-popup[open]')");
 await call('Page.reload');
 await waitFor("document.readyState==='complete'&&document.querySelector('dialog.site-popup')!==null");
 assert.equal(await evalJS("document.querySelectorAll('dialog.site-popup[open]').length"),0);
 if(await evalJS("!!document.querySelector('.menu-branch')")){
  await evalJS("document.querySelector('.menu-branch summary').click()");
  assert.ok(await evalJS("(()=>{const d=document.querySelector('.menu-branch'),r=d.querySelector('.menu-children').getBoundingClientRect();return d.open&&r.width>0&&r.left>=0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})()"));
  console.log('PASS mobile nested menu bounds');
 }
 console.log('PASS mobile sequential popup bounds and session dismissal '+popupCount);
 }
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:base+'/account/photo'});
 await waitFor("document.readyState==='complete'&&document.querySelector('form[data-profile-photo] input[type=file]')");
 const source=resolve('.wrangler/e2e/synthetic-photo.webp');
 writeFileSync(source,Buffer.from(photoSource,'base64'));
 const dom=await call('DOM.getDocument'),node=await call('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'form[data-profile-photo] input[type=file]'});
 await call('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[source]});
 await waitFor("document.querySelector('form[data-profile-photo] input[name=photo]').value.length>32&&!document.querySelector('form[data-profile-photo] button').disabled");
 await waitFor("(()=>{const img=document.querySelector('form[data-profile-photo] img');return img.naturalWidth===128&&img.naturalHeight===128})()");
 if(process.argv.includes('--inspect-photo')){
  const raw=Buffer.from(await evalJS("document.querySelector('form[data-profile-photo] input[name=photo]').value"),'base64');
  const chunks=[];for(let pos=12;pos+8<=raw.length;){const n=raw.readUInt32LE(pos+4);chunks.push({name:raw.toString('ascii',pos,pos+4),len:n,flags:raw[pos+8]});pos+=8+n+(n&1);}
  console.log('Synthetic browser photo '+JSON.stringify({bytes:raw.length,chunks,head:raw.subarray(0,40).toString('hex')}));
 }
 await evalJS("document.querySelector('form[data-profile-photo]').requestSubmit()");
 await waitFor("location.pathname==='/account/photo'&&document.querySelector('img[src^=\"/profile-photo/\"]')?.naturalWidth===128");
 await evalJS("document.querySelector('form[action=\"/account/photo/delete\"]').requestSubmit()");
 await waitFor("document.querySelector('dialog.delete-confirm[open]')");
 await evalJS("document.querySelector('dialog.delete-confirm button[value=delete]').click()");
 await waitFor("location.pathname==='/account/photo'&&document.readyState==='complete'&&!document.querySelector('img[src^=\"/profile-photo/\"]')");
 console.log('PASS actual browser crop, WebP save, load and deletion');
 await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:base+'/board/free/write'});
 const init=await waitFor("(()=>{const t=window.tinymce?.get('cb-post-body');return t?.initialized&&document.getElementById('cb-body-format')?.value==='html'&&t.getContainer()?.querySelector('.tox-toolbar__primary,.tox-toolbar,.tox-toolbar-overlord')?{version:tinymce.majorVersion+'.'+tinymce.minorVersion,language:t.options.get('language'),status:document.getElementById('cb-editor-status').textContent,readonly:t.mode.isReadOnly()}:null})()");
 assert.equal(init.version,'8.11.1');assert.equal(init.language,'ko-KR');assert.equal(init.readonly,false);assert.ok(init.status.includes('8.11.1'));
 assert.equal(await evalJS("tinymce.get('cb-post-body').options.get('skin')"),'oxide');
 assert.ok(await evalJS("[].concat(tinymce.get('cb-post-body').options.get('content_css')).includes('default')"));
 // Global community button geometry must not clip TinyMCE's statusbar.
 await evalJS("tinymce.get('cb-post-body').setContent('<p>One two three four five</p>')");
 const countBounds="(()=>{const e=tinymce.get('cb-post-body').getContainer(),s=e.querySelector('.tox-statusbar'),w=e.querySelector('.tox-statusbar__wordcount');if(!s||!w||!w.textContent.trim())return null;const r=s.getBoundingClientRect(),b=w.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(w);const t=range.getBoundingClientRect();return {ok:t.height>0&&t.top>=r.top&&t.bottom<=r.bottom&&t.left>=r.left&&t.right<=r.right&&b.top>=r.top&&b.bottom<=r.bottom&&b.right<=r.right&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1,bar:r.height,button:b.height,text:t.height}})()";
 for(const width of [320,390,768,1366,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await waitFor('innerWidth==='+width);
  const bounds=await waitFor(countBounds);
  assert.ok(bounds.ok,'Word count clipped at '+width+'px '+JSON.stringify(bounds));
  console.log('PASS statusbar word count fully visible '+width+'px '+JSON.stringify(bounds));
  if(width===390||width===1366)await captureUi('editor-status-'+width);
 }
 await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
 await captureUi('editor');
 console.log('PASS TinyMCE '+init.version+' Korean toolbar initialized');
 await evalJS("(()=>{const e=tinymce.get('cb-post-body');e.setContent('<p><strong>Browser QA format</strong></p>');document.querySelector('input[name=title]').value='Browser QA editor';document.querySelector('form[action=\"/board/free/write\"]').requestSubmit();return true;})()");
 const written=await waitFor("location.pathname.startsWith('/board/free/post/')&&document.querySelector('.rich-body strong')?.textContent==='Browser QA format'?location.pathname:null");
 console.log('PASS actual editor form submit and rich body render');
 await call('Page.navigate',{url:base+written+'/edit'});
 await waitFor("(()=>{const e=window.tinymce?.get('cb-post-body');return e?.initialized&&e.getContent().includes('<strong>Browser QA format</strong>')})()");
 console.log('PASS editor edit restores formatted content');
 // Exercise only the new bulk-post feature against this run's disposable browser-created post.
 const bulkId=Number(written.split('/').pop());
 assert.ok(Number.isSafeInteger(bulkId)&&bulkId>0);
 for(const action of ['pin','unpin','trash','restore']){
  const listPath='/admin/posts'+(action==='restore'?'?trash=1':'');
  await call('Page.navigate',{url:base+listPath});
  await waitFor("location.pathname==='/admin/posts'&&document.readyState==='complete'&&document.querySelector('input[name=bulk_"+bulkId+"]')");
  await evalJS("(()=>{const f=document.querySelector('form[action=\"/admin/posts/bulk/preview\"]');f.querySelector('input[name=bulk_"+bulkId+"]').checked=true;f.querySelector('select[name=action]').value="+JSON.stringify(action)+";f.requestSubmit();return true;})()");
  await waitFor("location.pathname==='/admin/posts/bulk/preview'&&document.readyState==='complete'&&document.querySelector('form[action=\"/admin/posts/bulk/apply\"]')");
  assert.equal(await evalJS("document.querySelector('input[name=confirm]').checked"),false);
  assert.equal(await evalJS("JSON.parse(document.querySelector('input[name=snapshot]').value)[0][0]"),bulkId);
  await evalJS("(()=>{const f=document.querySelector('form[action=\"/admin/posts/bulk/apply\"]');f.querySelector('input[name=confirm]').checked=true;f.requestSubmit();return true;})()");
  if(action==='trash'){await waitFor("document.querySelector('dialog.delete-confirm[open]')");await evalJS("document.querySelector('dialog.delete-confirm button[value=delete]').click()")}
  await waitFor("location.pathname==='/admin/posts/bulk/apply'&&document.readyState==='complete'&&document.querySelector('h1')?.textContent==='일괄 작업 완료'");
  console.log('PASS browser bulk '+action);
 }
 await call('Page.navigate',{url:base+written});
 await waitFor("location.pathname==="+JSON.stringify(written)+"&&document.querySelector('.rich-body strong')?.textContent==='Browser QA format'");
 console.log('PASS browser bulk restore preserves rich body');
 if(process.argv.includes('--gallery-fixture')){
  await call('Page.navigate',{url:base+'/board/qa-gallery'});
  const galleryPost=await waitFor("Array.from(document.querySelectorAll('a')).find(a=>a.textContent==='QA expiry second')?.getAttribute('href')");
  await call('Page.navigate',{url:base+galleryPost+'/edit'});
  await waitFor("document.readyState==='complete'&&document.querySelector('[data-compose-panel]')&&typeof window.cbAttachThumbnail==='function'");
  const cropCheck=await evalJS("(async()=>{const out=[];for(const [w,h] of [[800,200],[200,800],[384,384]]){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');ctx.fillStyle='#bd3926';ctx.fillRect(0,0,w,h);const blob=await new Promise(r=>c.toBlob(r,'image/png'));const file=new File([blob],'fixture.png',{type:'image/png'}),data=await window.cbRasterVariant(file,16384,'gallery',[384,320,256,128]);const image=new Image();image.src='data:image/webp;base64,'+data;await image.decode();const d=document.createElement('canvas');d.width=d.height=image.naturalWidth;const g=d.getContext('2d');g.drawImage(image,0,0);const pixels=[[0,0],[d.width-1,0],[0,d.height-1],[d.width-1,d.height-1]].map(([x,y])=>Array.from(g.getImageData(x,y,1,1).data));out.push(image.naturalWidth===384&&image.naturalHeight===384&&pixels.every(([r,g,b])=>r>140&&g<100&&b<100))}return out.every(Boolean)})()");
  assert.ok(cropCheck,'landscape, portrait and square thumbnails all fill the square without letterboxing');
  console.log('PASS browser crop fills fixed square for three source aspect ratios');
  const dom=await call('DOM.getDocument'),file=await call('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'[data-compose-file]'});
  await call('DOM.setFileInputFiles',{nodeId:file.nodeId,files:[source]});
  await waitFor("Array.from(document.querySelectorAll('[data-compose-list] li')).some(x=>x.textContent.includes('synthetic-photo.webp'))");
  await call('Page.navigate',{url:base+galleryPost});
  const filePath=await waitFor("Array.from(document.querySelectorAll('a')).find(a=>a.textContent==='synthetic-photo.webp')?.getAttribute('href')");
  const thumb='/thumbnail/'+galleryPost.split('/').at(-1)+'/'+filePath.split('/').at(-1);
  await call('Page.navigate',{url:base+'/board/qa-gallery'});
  await waitFor("Array.from(document.querySelectorAll('img')).some(i=>i.getAttribute('src')==="+JSON.stringify(thumb)+"&&i.naturalWidth===384&&i.naturalHeight===384)");
  for(const width of [1920,1366,768,390,320]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
   await waitFor('innerWidth==='+width);
   const grid=await evalJS("(()=>{const l=document.querySelector('.gallery-list'),i=l.querySelector('.gallery-preview'),r=i.getBoundingClientRect();return {cols:getComputedStyle(l).gridTemplateColumns.split(' ').length,w:r.width,h:r.height,ok:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&getComputedStyle(i).objectFit==='cover'}})()");
   assert.equal(grid.cols,width<=360?1:width<=640?2:width<=850?3:4);
   assert.ok(grid.ok&&grid.w>=130&&Math.abs(grid.w-grid.h)<2);
   console.log('PASS uniform gallery '+width+'px '+grid.cols+' columns '+Math.round(grid.w)+'px');
   if(width===1366||width===390)await captureUi('gallery-'+width);
  }
  await call('Emulation.setDeviceMetricsOverride',{width:1366,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:base+galleryPost});
  await waitFor("document.querySelector('form[action='+JSON.stringify("+JSON.stringify(filePath+'/delete')+")+']')");
  await evalJS("Array.from(document.forms).find(f=>f.getAttribute('action')==="+JSON.stringify(filePath+'/delete')+").requestSubmit()");
  await waitFor("document.readyState==='complete'&&!Array.from(document.querySelectorAll('a')).some(a=>a.getAttribute('href')==="+JSON.stringify(filePath)+")");
  console.log('PASS actual browser original upload, automatic WebP thumbnail, gallery render and deletion');
 }
 const relevant=errors.filter(x=>!x.includes('favicon.ico'));
 if(relevant.length)console.log('Browser console diagnostics: '+JSON.stringify(relevant.slice(-8)));
 if(failed.filter(x=>!x.endsWith('/favicon.ico')).length)throw Error('Asset failures: '+JSON.stringify(failed));
}finally{
 if(ws)ws.close();
 proc.kill();
 await delay(500);
 // Test data is inside the already isolated E2E state; outer cleanup removes it.
}
