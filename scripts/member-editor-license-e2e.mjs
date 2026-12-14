// Native browser forms, not synthetic Origin headers. Loopback fixture only.
// Intercept provider navigations before sending any network request.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
assert.match(base,/^http:\/\/127\.0\.0\.1:\d{1,5}$/);
// Credentials below belong only to the disposable E2E fixture.
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-member-editor-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','about:blank'],{stdio:'ignore'});
let ws,call,count=0,holdLoad=false,heldLoad=null;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 while(!existsSync(marker)){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');await delay(100)}
 const port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0]);
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),posts=[],outbound=[],responses=[];
 ws.addEventListener('message',event=>{
  const r=JSON.parse(event.data);
  if(r.id){const p=pending.get(r.id);if(p){pending.delete(r.id);r.error?p.reject(Error(r.error.message)):p.resolve(r.result)}return}
  if(r.method==='Fetch.requestPaused'){
   const {requestId,request}=r.params,u=new URL(request.url);
   if(holdLoad&&u.origin===base&&u.pathname==='/board/free/drafts'&&u.searchParams.get('op')==='load'){heldLoad=requestId;return}
   if(u.origin!==base){outbound.push({origin:u.origin,path:u.pathname,callback:u.searchParams.get('redirect_uri'),referer:Object.entries(request.headers).find(([k])=>k.toLowerCase()==='referer')?.[1]||''});void call('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from('<h1>Intercepted provider</h1>').toString('base64')});}
   else {if(request.method==='POST')posts.push({path:u.pathname,origin:Object.entries(request.headers).find(([k])=>k.toLowerCase()==='origin')?.[1]||''});void call('Fetch.continueRequest',{requestId})}
  }
  if(r.method==='Network.responseReceived'&&r.params.type==='Document'){const u=new URL(r.params.response.url);if(u.origin===base)responses.push({path:u.pathname,status:r.params.response.status,policy:Object.entries(r.params.response.headers).find(([k])=>k.toLowerCase()==='referrer-policy')?.[1]||''})}
 });
 call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Browser script failed');return r.result.value};
 const wait=async(expression,ms=10000)=>{const end=Date.now()+ms;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname+location.search==='+JSON.stringify(path)+"&&document.readyState==='complete'")};
 const submit=async expression=>{await ev('window.__cbNavigating=true;'+expression);await wait("!window.__cbNavigating&&document.readyState==='complete'")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 await call('Page.enable');await call('Network.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});

 await nav('/login');
 await submit("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value='qa_points';f.elements.password.value='Local-QA-points-1234';f.requestSubmit()})()");
 assert.equal(await ev('location.pathname'),'/',JSON.stringify(responses.slice(-4)));
 await nav('/account');
 check('ordinary member login',await ev("document.body.innerText.includes('Point QA')"));
 // All member-facing sections share the same layout and theme. Use the
 // ordinary-member fixture, not an administrator with broader visibility.
 const uiPaths=['/account','/account/photo','/account/password','/account/email','/account/social','/account/scraps','/account/points','/account/messages','/account/messages/new','/account/notifications','/account/reports','/account/inquiries','/account/communications','/account/mail-preferences','/account/withdraw','/board/free','/search?q=pagination','/latest-comments','/polls','/faq','/content'];
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 for(const wanted of ['light','dark']){
  if(await ev("document.documentElement.dataset.mode")!==wanted)await ev("document.querySelector('#cb-appearance').click()");
  for(const width of [320,390,1366]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
   await wait('innerWidth==='+width);
   for(const path of uiPaths){
    await nav(path);
    const result=await ev("(()=>{const d=document.documentElement,m=document.querySelector('main'),r=m.getBoundingClientRect(),nav=m.querySelector('.member-navigation'),member=location.pathname.startsWith('/account'),v=d.clientWidth;return {mode:d.dataset.mode,ui:d.dataset.ui,kind:m.dataset.pageKind,heading:m.querySelector('h1').textContent,ok:d.scrollWidth<=v+1&&r.left>=0&&r.right<=v+1&&(!member||nav&&!!nav.querySelector('[aria-current=page]'))&&[...m.querySelectorAll('.table-wrap,.member-content,.member-navigation,.choice-field')].every(e=>{const b=e.getBoundingClientRect();return b.left>=-1&&b.right<=v+1})}})()");
    check('public member UI '+wanted+' '+width+' '+path,result.ui==='public'&&result.mode===wanted&&result.ok&&(!path.startsWith('/account')||result.kind==='account'));
    if(process.env.CB_CROWD_CAPTURE&&['/account','/account/messages','/account/points'].includes(path)&&width!==320){
     const shot=await call('Page.captureScreenshot',{format:'jpeg',quality:75,captureBeyondViewport:false});
     writeFileSync(join(process.env.CB_CROWD_CAPTURE,path.slice(1).replaceAll('/','-')+'-'+wanted+'-'+width+'.jpg'),Buffer.from(shot.data,'base64'));
    }
   }
  }
 }
 await ev("document.querySelector('#cb-appearance').click()");
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 await call('Emulation.clearDeviceMetricsOverride');
 await nav('/board/free/write');
 const ready="!!window.tinymce?.get('cb-post-body')?.initialized";
 await wait(ready);
 check('TinyMCE 8.11.1 in ordinary member session',await ev("tinymce.majorVersion+'.'+tinymce.minorVersion==='8.11.1'&&!tinymce.get('cb-post-body').mode.isReadOnly()"));
 check('GPL mode and source notice',await ev("tinymce.get('cb-post-body').options.get('license_key')==='gpl'&&!!document.querySelector('a[href=\"/open-source\"]')"));
 for(const width of [320,1920]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await delay(300);
  check('editor width '+width,await ev("document.documentElement.scrollWidth<=innerWidth+2"));
 }
 await call('Emulation.clearDeviceMetricsOverride');
 const autosaveStart=Date.now();
 await ev("(()=>{const f=document.querySelector('form[action=\"/board/free/write\"]');f.elements.title.value='QA GPL editor browser';const ed=tinymce.get('cb-post-body');ed.setContent('<h2>QA browser heading</h2><p><strong>QA browser formatted text</strong></p>');f.elements.title.dispatchEvent(new Event('input',{bubbles:true}))})()");
 await wait("Number(document.querySelector('[name=draft_revision]').value)>0",42000);
 check('real 30-second rich draft autosave',Date.now()-autosaveStart>=28500&&posts.filter(p=>p.path==='/board/free/drafts').length===1);
 await ev("tinymce.get('cb-post-body').setContent('<h2>QA browser heading</h2><p><strong>QA browser formatted text</strong></p><p>Manual revision</p>');document.querySelector('[data-draft-save]').click()");
 await wait("Number(document.querySelector('[name=draft_revision]').value)===2");
 check('manual save updates revision',true);
 await nav('/board/free/write');await wait(ready);
 await ev("document.querySelector('[data-draft-list]').click()");
 await wait("Array.from(document.querySelector('[data-draft-select]').options).some(o=>o.textContent.includes('QA GPL editor browser'))");
 holdLoad=true;
 await ev("(()=>{const s=document.querySelector('[data-draft-select]');s.value=Array.from(s.options).find(o=>o.textContent.includes('QA GPL editor browser')).value;document.querySelector('[data-draft-load]').click()})()");
 for(let i=0;!heldLoad&&i<100;i++)await delay(80);
 assert.ok(heldLoad,'held draft load request');
 check('draft controls disabled while loading',await ev("document.querySelector('[data-draft-new]').disabled&&document.querySelector('[data-draft-save]').disabled"));
 await ev("(()=>{const f=document.querySelector('form[action=\"/board/free/write\"]');f.elements.title.value='QA new unsaved typing';f.elements.title.dispatchEvent(new Event('input',{bubbles:true}));tinymce.get('cb-post-body').setContent('<p>Do not overwrite this</p>')})()");
 holdLoad=false;await call('Fetch.continueRequest',{requestId:heldLoad});heldLoad=null;
 await wait("!document.querySelector('[data-draft-load]').disabled");
 check('slow load preserves new edits and draft identity',await ev("document.querySelector('[name=title]').value==='QA new unsaved typing'&&tinymce.get('cb-post-body').getContent().includes('Do not overwrite this')&&document.querySelector('[name=draft_revision]').value==='0'"));
 await ev('window.confirm=()=>true');
 await ev("(()=>{const s=document.querySelector('[data-draft-select]');s.value=Array.from(s.options).find(o=>o.textContent.includes('QA GPL editor browser')).value;document.querySelector('[data-draft-load]').click()})()");
 await wait("tinymce.get('cb-post-body').getContent().includes('QA browser formatted text')");
 check('rich draft restored',await ev("tinymce.get('cb-post-body').getContent().includes('<strong>QA browser formatted text</strong>')"));
 await submit("document.querySelector('form[action=\"/board/free/write\"]').requestSubmit()");
 const post=await ev('location.pathname');assert.match(post,/^\/board\/free\/post\/\d+$/);
 check('published rich formatting',await ev("document.querySelector('.post-body strong')?.textContent==='QA browser formatted text'"));
 const shareUrl=base+post;
 check('share is the only address action',await ev("document.querySelectorAll('[data-share]').length===1&&!document.querySelector('[data-copy-link]')"));
 await ev("window.__shares=[];window.__copies=[];Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__shares.push(data)}});Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copies.push(value)}}});document.querySelector('[data-share]').click()");
 await wait('window.__shares.length===1');
 check('share invokes native API contract with canonical URL',await ev('window.__shares[0].url==='+JSON.stringify(shareUrl)+'&&window.__copies.length===0'));
 await ev("Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new DOMException('cancelled','AbortError')}});document.querySelector('[data-share]').click()");await delay(100);
 check('cancelled share does not copy',await ev('window.__copies.length===0'));
 await ev("Object.defineProperty(navigator,'share',{configurable:true,value:undefined});document.querySelector('[data-share]').click()");await wait('window.__copies.length===1');
 check('share without native API copies canonical URL',await ev('window.__copies[0]==='+JSON.stringify(shareUrl)));
 await ev("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('blocked')}}});document.querySelector('[data-share]').click();document.querySelector('[data-share]').click()");
 await wait("!!document.querySelector('[data-share-fallback]')");
 check('clipboard denied reuses one selected address',await ev("document.querySelectorAll('[data-share-fallback]').length===1&&document.activeElement===document.querySelector('[data-share-fallback]')&&document.activeElement.value==="+JSON.stringify(shareUrl)));
 await nav(post+'/edit');await wait(ready);
 check('ordinary member edit restores formatting',await ev("tinymce.get('cb-post-body').getContent().includes('QA browser formatted text')"));
 await nav('/open-source');
 check('public GPL source links',await ev("!!document.querySelector('a[href=\"/LICENSE.txt\"]')&&Array.from(document.querySelectorAll('a')).some(a=>a.href.startsWith('https://github.com/UzuCore/dcwx/tree/'))"));
 check('no outbound navigation',outbound.length===0);
 console.log('Member editor browser '+count+' passed');
}finally{
 if(ws)ws.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}
 rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
