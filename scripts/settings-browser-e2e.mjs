// Isolated local settings UI regression. Never target production.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base=process.env.CB_UI_BASE||'http://127.0.0.1:8794';
assert.match(base,/^http:\/\/127\.0\.0\.1:\d{1,5}$/);
const creds=JSON.parse(readFileSync(process.env.CB_UI_CREDS||'.wrangler/e2e/private/initial-admin.json','utf8'));
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium executable required');
const profile=mkdtempSync(join(tmpdir(),'cb-settings-browser-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','about:blank'],{stdio:'ignore'});
let ws,call;
try{
 const deadline=Date.now()+18000;
 while(!existsSync(join(profile,'DevToolsActivePort'))){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Isolated browser startup failed');await delay(100)}
 const port=Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
 const target=(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',ev=>{const v=JSON.parse(ev.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text)});
 call=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;pending.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const until=Date.now()+15000;while(Date.now()<until){try{const r=await ev(expression);if(r)return r}catch{}await delay(100)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')");assert.notEqual(await ev("document.querySelector('main h1')?.textContent"),'안내',path)};
 const width=async n=>call('Emulation.setDeviceMetricsOverride',{width:n,height:900,deviceScaleFactor:1,mobile:false});
 const clip=process.env.CB_UI_CAPTURE;
 const capture=async name=>{if(clip){const r=await call('Page.captureScreenshot',{format:'jpeg',quality:65,captureBeyondViewport:false});writeFileSync(join(clip,name+'.jpg'),Buffer.from(r.data,'base64'))}};
 await call('Page.enable');await call('Runtime.enable');await width(1366);
 await nav('/login');
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(creds.username)+";f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit();return true})()");
 await wait("location.pathname!=='/login'&&document.readyState==='complete'");
 await nav('/admin/settings');
 assert.ok(await ev("document.querySelectorAll('.admin-nav-group').length===7&&document.querySelectorAll('.admin-nav-group[open]').length===1&&document.querySelectorAll('.settings-section').length>=4"));
 assert.ok(await ev("(()=>{const f=document.querySelector('form[action=\"/admin/settings\"]');return f.querySelectorAll('input[type=checkbox]').length===4&&f.querySelectorAll('select').length===1})()"));
 await capture('settings-dark');
 // Exercise both states through the native browser form and actual POST.
 const original=await ev("document.querySelector('input[type=checkbox][name=registration]').checked");
 for(const value of [!original,original]){
  await nav('/admin/settings');
  assert.ok(await ev("(()=>{const f=document.querySelector('form[action=\"/admin/settings\"]'),c=f.querySelector('input[type=checkbox][name=registration]');if(c.checked!=="+value+")c.click();const data=new FormData(f);return data.getAll('registration').join(',')===("+value+"?'0,1':'0')})()"));
  await ev("window.__cbNavigating=true;document.querySelector('form[action=\"/admin/settings\"]').requestSubmit()");
  await wait("!window.__cbNavigating&&location.pathname==='/admin/settings'&&document.readyState==='complete'&&document.querySelector('input[type=checkbox][name=registration]')?.checked==="+value);
 }
 await nav('/admin/boards');
 assert.ok(await ev("!!document.querySelector('a[href=\"/admin/boards/new\"]')&&!document.querySelector('main form[action=\"/admin/boards\"]')"));
 await nav('/admin/boards/new');
 const slug='qa-ui-'+Date.now().toString(36);
 await ev("(()=>{const f=document.querySelector('form[action=\"/admin/boards\"]');f.elements.slug.value="+JSON.stringify(slug)+";f.elements.name.value='UI fixture';f.querySelector('input[name=skin][value=gallery]').click();f.querySelector('input[name=secret_mode][value=\"1\"]').click();f.querySelector('input[type=checkbox][name=comments_enabled]').checked=false;f.querySelector('input[type=checkbox][name=good_enabled]').checked=true;f.requestSubmit();return true})()");
 await wait("location.pathname==='/admin/boards'&&document.readyState==='complete'");
 const edit=await ev("(()=>{const row=[...document.querySelectorAll('main tbody tr')].find(r=>r.cells[0]?.textContent==="+JSON.stringify(slug)+");return row?.querySelector('a[href^=\"/admin/boards/\"]:not([href$=\"/clone\"])')?.getAttribute('href')})()");
 assert.match(edit,/^\/admin\/boards\/\d+$/);
 await nav(edit);
 assert.ok(await ev("document.querySelectorAll('.settings-section').length===6&&document.querySelector('input[name=skin]:checked').value==='gallery'&&document.querySelector('input[name=secret_mode]:checked').value==='1'&&!document.querySelector('input[type=checkbox][name=comments_enabled]').checked&&document.querySelector('input[type=checkbox][name=good_enabled]').checked"));
 await capture('board-settings-dark');
 const pages=['/admin','/admin/settings','/admin/boards','/admin/boards/new',edit,'/admin/board-policy/'+edit.split('/').at(-1),'/admin/home','/admin/users','/admin/registration-policy','/admin/staff-board-display','/admin/group-access/1','/admin/views','/admin/moderation','/admin/stats','/admin/site-content','/admin/posts','/admin/legacy-archive','/search','/board/'+slug,'/board/'+slug+'/write','/polls'];
 let tested=0;
 for(const mode of ['dark','light']){
  await nav('/admin/settings');
  await wait("!document.getElementById('cb-appearance').hidden");
  if(await ev("document.documentElement.dataset.mode")!==mode)await ev("document.getElementById('cb-appearance').click()");
  assert.equal(await ev("document.documentElement.dataset.mode"),mode);
  if(mode==='light')await capture('settings-light');
  for(const size of mode==='dark'?[1920,1366,1024,768,390,320]:[1366,390,320]){
   await width(size);
   for(const path of pages){
    await nav(path);
    const result=await ev("(()=>{const main=document.querySelector('main'),client=document.documentElement.clientWidth,r=main.getBoundingClientRect();return {scroll:document.documentElement.scrollWidth,client,left:r.left,right:r.right,controls:[...main.querySelectorAll('.choice-field,.radio-option,.check-option,.settings-section,.settings-jump')].filter(x=>x.getClientRects().length).every(x=>{const b=x.getBoundingClientRect();return b.left>=-1&&b.right<=client+1}),title:main.querySelector('h1')?.textContent}})()");
    assert.ok(result.scroll<=result.client+1&&result.left>=-1&&result.right<=result.client+1&&result.controls,mode+' '+size+' '+path+' overflow '+JSON.stringify(result));
    tested++;
    if(mode==='dark'&&size===390&&path===edit)await capture('board-settings-mobile');
   }
  }
 }
 await width(1366);await nav('/board/'+slug);
 await ev("document.querySelector('.board-sort a[href*=\"sort=comments\"]').click()");
 await wait("new URLSearchParams(location.search).get('sort')==='comments'&&document.readyState==='complete'");
 await ev("(()=>{const f=document.querySelector('form.board-search-form');f.querySelector('input[name=mode][value=title]').click();if(f.querySelector('select[name=category],input[type=radio][name=sort]'))throw Error('Duplicate search filters');f.requestSubmit();return true})()");
 await wait("new URLSearchParams(location.search).get('mode')==='title'&&new URLSearchParams(location.search).get('sort')==='comments'&&document.readyState==='complete'");
 await nav('/board/'+slug+'/write');
 assert.ok(await ev("(()=>{const f=[...document.querySelectorAll('main form')].find(x=>x.querySelector('input[name=title]'));f.querySelector('input[name=secret][value=\"1\"]').click();f.querySelector('input[type=checkbox][name=pinned]').click();const d=new FormData(f);return d.get('secret')==='1'&&d.getAll('pinned').join(',')==='0,1'})()"));
 assert.equal(await ev("document.documentElement.dataset.ui"),'public');
 // Native public choices stay unboxed in both palettes and both states,
 // while labels remain clickable and the hidden checkbox value survives.
 let nativeChecks=0;
 for(const mode of ['light','dark']){
  if(await ev("document.documentElement.dataset.mode")!==mode)await ev("document.getElementById('cb-appearance').click()");
  for(const size of [320,390,1366]){
   await width(size);await wait('innerWidth==='+size);
   const result=await ev("(()=>{const f=[...document.querySelectorAll('main form')].find(x=>x.querySelector('input[name=title]')),r=f.querySelectorAll('input[type=radio][name=secret]'),c=f.querySelector('input[type=checkbox][name=pinned]');const plain=el=>{const s=getComputedStyle(el),i=el.querySelector('input:not([type=hidden])');return s.borderTopWidth==='0px'&&s.backgroundColor==='rgba(0, 0, 0, 0)'&&i.getBoundingClientRect().width>=16};r[0].closest('label').querySelector('span').click();if(c.checked)c.closest('label').querySelector('span').click();const before=new FormData(f);const off=before.get('secret')==='0'&&before.getAll('pinned').join(',')==='0'&&[...r,c].every(i=>plain(i.closest('label')));r[1].closest('label').querySelector('span').click();c.closest('label').querySelector('span').click();const after=new FormData(f);return off&&after.get('secret')==='1'&&after.getAll('pinned').join(',')==='0,1'&&[...r,c].every(i=>plain(i.closest('label')))&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1})()");
   assert.ok(result,mode+' '+size+' native public choices');nativeChecks++;
  }
 }
 await ev("document.querySelector('input[name=secret][value=\"1\"]').focus()");
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
 assert.ok(await ev("(()=>{const i=document.querySelector('input[name=secret][value=\"0\"]');return i.checked&&i===document.activeElement&&getComputedStyle(i).outlineWidth==='2px'})()"));
 await capture('public-native-choices');
 await nav('/admin/settings');
 assert.ok(await ev("(()=>{const s=getComputedStyle(document.querySelector('.check-option'));return s.borderTopWidth==='1px'&&s.backgroundColor!=='rgba(0, 0, 0, 0)'})()"));
 console.log('PASS '+nativeChecks+' native public choice layouts, keyboard focus, unchanged admin choice boxes');
 await nav('/board/'+slug+'/write');
 assert.ok(!await ev("!!document.querySelector('.admin-nav-group')"));
 // Real pointer hit testing, not merely programmatic disclosure toggles.
 let menuTests=0;
 const click=async selector=>{
  const point=await ev("(()=>{const e=document.querySelector("+JSON.stringify(selector)+"),r=e.getBoundingClientRect();return {x:r.left+"+(selector==='main h1'?'Math.min(8,r.width/2)':'r.width/2')+",y:r.top+Math.min(12,r.height/2)}})()");
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 };
 for(const size of [320,390,1366]){
  await width(size);await nav('/board/'+slug);
  await click('.account-trigger');await wait("document.querySelector('.account-menu').open");
  assert.ok(await ev("(()=>{const p=document.querySelector('.account-panel'),r=p.getBoundingClientRect(),o=document.createElement('div');o.id='qa-overlap';Object.assign(o.style,{position:'fixed',inset:'0',zIndex:'9999',background:'transparent'});document.body.append(o);const hit=document.elementFromPoint(r.left+r.width/2,r.top+12);return p.contains(hit)&&r.left>=-1&&r.right<=innerWidth+1})()"),'menu above high stacking layer '+size);
  await click('.account-panel-heading');
  assert.ok(await ev("document.querySelector('.account-menu').open"),'inside menu click stays open');
  await ev("document.getElementById('qa-overlap').remove()");
  await click('main h1');
  await wait("!document.querySelector('.account-menu').open");
  await click('.account-trigger');await wait("document.querySelector('.account-menu').open");
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.ok(await ev("!document.querySelector('.account-menu').open&&document.activeElement===document.querySelector('.account-trigger')&&getComputedStyle(document.querySelector('header')).zIndex==='20'"));
  menuTests++;
 }
 console.log('PASS menu stacking, pointer dismissal and Escape/focus at '+menuTests+' viewport widths');
 assert.equal(errors.length,0,JSON.stringify(errors));
 console.log('PASS settings checkbox roundtrip, board creation radio/checkbox roundtrip, board search and write form, '+tested+' responsive layouts (dark/light)');
}finally{
 if(call&&ws?.readyState===1){try{await Promise.race([call('Browser.close'),delay(1000)])}catch{}}
 ws?.close();if(proc.exitCode===null)proc.kill();await delay(400);
 try{rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200})}catch{console.warn('Temporary browser profile cleanup failed')}
}
