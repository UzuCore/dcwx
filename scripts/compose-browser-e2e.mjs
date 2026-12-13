// Real Chromium regression for member compose, using only disposable loopback data.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794',chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-compose-browser-')),file=join(profile,'fixture.txt');writeFileSync(file,'Compose browser fixture');
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--no-proxy-server','about:blank'],{stdio:'ignore'});
let ws,count=0;
const check=(name,ok)=>{assert.ok(ok,name);console.log('PASS '+name);count++};
try{
 for(let i=0;!existsSync(join(profile,'DevToolsActivePort'));i++){if(i>=150||proc.exitCode!==null)throw Error('Browser startup failed');await delay(100)}
 const port=Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]),target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),diagnostics=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown')diagnostics.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 const wait=async(expression,ms=12000)=>{const end=Date.now()+ms;while(Date.now()<end){try{const r=await ev(expression);if(r)return r}catch{}await delay(100)}throw Error('Browser condition failed: '+expression+'; diagnostics '+diagnostics.slice(-3).join('; '))};
 const nav=async path=>{await call('Page.navigate',{url:base+path});await wait("location.pathname==="+JSON.stringify(path)+"&&document.readyState==='complete'")};
 await call('Page.enable');await call('Runtime.enable');await call('DOM.enable');
 const adminCreds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
 await nav('/login');
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(adminCreds.username)+";f.elements.password.value="+JSON.stringify(adminCreds.password)+";f.requestSubmit()})()");
 await wait("location.pathname==='/admin'&&document.readyState==='complete'");
 await nav('/board/free/write');
 await wait("window.tinymce?.get('cb-post-body')?.initialized");
 for(const width of [320,390,768,1366,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await wait('innerWidth==='+width);
  check('admin notice checkbox above editor '+width,await ev("(()=>{const p=document.querySelector('input[type=checkbox][name=pinned]'), t=document.querySelector('input[name=title]'), e=window.tinymce.get('cb-post-body').getContainer();if(!p||!t||!e)return false;const box=p.getBoundingClientRect();return box.width>0&&box.bottom<=t.getBoundingClientRect().top&&t.getBoundingClientRect().bottom<=e.getBoundingClientRect().top&&t.closest('label').nextElementSibling?.contains(e)&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})()"));
 }
 await call('Network.clearBrowserCookies');
 await nav('/login');
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value='qa_other';f.elements.password.value='LocalOnly-New-QA-123456';f.requestSubmit()})()");
 await wait("location.pathname==='/'&&document.readyState==='complete'");
 await nav('/board/free/write');
 await wait("window.tinymce?.get('cb-post-body')?.initialized&&!!window.cbComposeFiles");
 const ed="tinymce.get('cb-post-body')";
 check('minimal title and body controls retain accessible names without visible labels',await ev("(()=>{const t=document.querySelector('input[name=title]'),b=document.getElementById('cb-post-body'),text=l=>[...l.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim();return t.getAttribute('aria-label')==='제목'&&b.getAttribute('aria-label')==='내용'&&!!t.placeholder&&!text(t.closest('label'))&&!text(b.closest('label'))})()"));
 check('compose section headings are unboxed',await ev("(()=>{const o=document.querySelector('.compose-options'),d=document.querySelector('[data-draft-tools]');return o.querySelector('h2.compose-section-title')?.textContent==='게시글 옵션'&&d.previousElementSibling?.textContent==='임시글'&&getComputedStyle(o).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(o).borderTopWidth==='0px'})()"));
 check('member editor shows file panel and image toolbar',await ev("!!document.querySelector('[data-compose-file]')&&"+ed+".options.get('toolbar').includes('cbimage')&&!!"+ed+".getContainer().querySelector('button[aria-label=\"본문 이미지 업로드\"],button[title=\"본문 이미지 업로드\"]')"));
 for(const width of [320,390,768,1366,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await wait('innerWidth==='+width);
  check('compose responsive '+width,await ev("(()=>{const panel=document.querySelector('[data-compose-panel]'),e=panel.getBoundingClientRect(),t=document.querySelector('input[name=title]'),editor=tinymce.get('cb-post-body').getContainer(),options=document.querySelector('.compose-options');return t.closest('label').nextElementSibling?.contains(editor)&&(!options||options.getBoundingClientRect().bottom<=t.getBoundingClientRect().top)&&e.top>=editor.getBoundingClientRect().bottom&&e.left>=0&&e.right<=document.documentElement.clientWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})()"));
 }
 if(process.argv.includes('--capture-ui')){
  for(const width of [390,1366]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
   await wait('innerWidth==='+width);
   await ev("window.scrollTo(0,Math.max(0,document.querySelector('.compose-options').getBoundingClientRect().top+scrollY-36))");
   const shot=await call('Page.captureScreenshot',{format:'jpeg',quality:85,captureBeyondViewport:false});
   writeFileSync('.wrangler/e2e/ui-compose-'+width+'.jpg',Buffer.from(shot.data,'base64'));
  }
 }
 await ev("document.querySelector('input[name=title]').value='QA browser staged compose';"+ed+".setContent('<p>Browser composed image</p>')");
 const dom=await call('DOM.getDocument'),node=await call('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'[data-compose-file]'});
 await call('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});
 await wait("document.querySelector('[data-compose-list]').textContent.includes('fixture.txt')&&!window.cbComposeFiles.isBusy()");
 check('real file picker uploaded before save',await ev("JSON.parse(document.querySelector('input[name=compose_files]').value).length===1"));
 // A real toolbar click; emulate the selected file in the temporary native picker.
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=';
 await ev("(()=>{const orig=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file'&&!this.isConnected){const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob("+JSON.stringify(png)+"),c=>c.charCodeAt(0))],'fixture.png',{type:'image/png'}));this.files=dt.files;this.dispatchEvent(new Event('change'));HTMLInputElement.prototype.click=orig}else orig.call(this)};"+ed+".getContainer().querySelector('button[aria-label=\"본문 이미지 업로드\"],button[title=\"본문 이미지 업로드\"]').click()})()");
 await wait(ed+".getBody().querySelector('img[src^=\"/compose-media/\"]')?.naturalWidth===1&&!window.cbComposeFiles.isBusy()");
 check('image toolbar inserted actual private preview',await ev("JSON.parse(document.querySelector('input[name=compose_files]').value).length===2"));
 await ev("document.querySelector('[data-draft-save]').click()");
 await wait("Number(document.querySelector('input[name=draft_revision]').value)>0");
 const draft=await ev("document.querySelector('input[name=draft_id]').value");
 await nav('/board/free/write');
 await wait(ed+".initialized&&!!window.cbComposeFiles");
 await ev("document.querySelector('[data-draft-list]').click()");
 await wait("[...document.querySelector('[data-draft-select]').options].some(o=>o.value==="+JSON.stringify(draft)+")");
 await ev("document.querySelector('[data-draft-select]').value="+JSON.stringify(draft)+";document.querySelector('[data-draft-load]').click()");
 await wait(ed+".getBody().querySelector('img[src^=\"/compose-media/\"]')?.naturalWidth===1&&document.querySelector('[data-compose-list]').textContent.includes('fixture.txt')");
 check('browser draft restores both files and image',await ev("JSON.parse(document.querySelector('input[name=compose_files]').value).length===2"));
 await ev("document.querySelector('form[action=\"/board/free/write\"]').requestSubmit()");
 const post=await wait("location.pathname.startsWith('/board/free/post/')&&document.querySelector('.post-body img[src^=\"/media/\"]')?.naturalWidth===1?location.pathname:null");
 check('browser saves rich image and attachment together',await ev("document.querySelector('.attachment-panel').textContent.includes('fixture.txt')&&document.querySelector('.attachment-panel').textContent.includes('fixture.png')&&!document.querySelector('form[data-upload]')"));
 await nav(post+'/edit');
 await wait("!!window.cbComposeFiles&&"+ed+".initialized");
 check('edit screen shows saved file list',await ev("document.querySelector('[data-compose-list]').textContent.includes('fixture.txt')&&document.querySelector('[data-compose-list]').textContent.includes('fixture.png')"));
 for(const width of [320,390,768,1366,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await wait('innerWidth==='+width);
  check('edit title immediately precedes body '+width,await ev("(()=>{const t=document.querySelector('input[name=title]'),e=tinymce.get('cb-post-body').getContainer();return t.closest('label').nextElementSibling?.contains(e)&&t.getBoundingClientRect().bottom<=e.getBoundingClientRect().top&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})()"));
 }
 console.log('Compose browser '+count+' passed');
}finally{
 ws?.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
