// Localhost synthetic fixture only. Real browser navigation and form POST.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-staff-browser-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','about:blank'],{stdio:'ignore'});
let ws,call,count=0;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;
 while(!existsSync(marker)){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');await delay(100)}
 const port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0]),target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text)});
 call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')");assert.notEqual(await ev("document.querySelector('main h1')?.textContent"),'안내')};
 const submit=async expression=>{await ev('window.__cbNavigating=true;'+expression);await wait("!window.__cbNavigating&&document.readyState==='complete'")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 const width=n=>call('Emulation.setDeviceMetricsOverride',{width:n,height:900,deviceScaleFactor:1,mobile:false});
 await call('Page.enable');await call('Runtime.enable');await width(1366);
 await nav('/login');
 await submit("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(creds.username)+";f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()");
 await nav('/admin/users?q=qa_service_staff');
 const href=await ev("(()=>{const r=[...document.querySelectorAll('main tbody tr')].find(x=>x.textContent.includes('qa_service_staff'));return r?.querySelector('a[href^=\"/admin/users/\"]')?.getAttribute('href')})()");
 assert.match(href,/^\/admin\/users\/\d+$/);
 await nav(href);
 const hub=await ev("document.querySelector('a[href^=\"/admin/staff/member/\"]').getAttribute('href')");
 assert.match(hub,/^\/admin\/staff\/member\/\d+$/);
 await nav(hub);
 const grant="main form[action=\"/admin/staff-menus\"]";
 await submit("(()=>{const f=document.querySelector("+JSON.stringify(grant)+");f.elements.menu.value='storage';f.elements.confirm.checked=true;f.requestSubmit()})()");
 check('native grant POST returns to member',await ev("location.pathname==="+JSON.stringify(hub)+"&&document.querySelector('main form[action=\"/admin/staff-menus/revoke\"]')!==null"));
 for(const mode of ['dark','light']){
  await wait("!document.getElementById('cb-appearance').hidden");
  if(await ev("document.documentElement.dataset.mode")!==mode)await ev("document.getElementById('cb-appearance').click()");
  for(const size of [1920,768,390,320]){
   await width(size);
   for(const path of [hub,'/admin/staff']){
    await nav(path);
    const m=await ev("(()=>{const main=document.querySelector('main'),client=document.documentElement.clientWidth;return {scroll:document.documentElement.scrollWidth,client,controls:[...main.querySelectorAll('section select,section input:not([type=hidden]),section button')].filter(x=>x.getClientRects().length).every(x=>{const b=x.getBoundingClientRect();return b.left>=-1&&b.right<=client+1})}})()");
    check(mode+' '+size+' '+path,m.scroll<=m.client+1&&m.controls);
   }
  }
 }
 await width(1366);await nav(hub);
 await submit("document.querySelector('main form[action=\"/admin/staff-menus/revoke\"]').requestSubmit()");
 check('native revoke POST returns to member',await ev("location.pathname==="+JSON.stringify(hub)+"&&!document.querySelector('main form[action=\"/admin/staff-menus/revoke\"]')"));
 assert.equal(errors.length,0);
 console.log('Staff browser E2E '+count+' passed');
}finally{
 if(call&&ws?.readyState===1){try{await Promise.race([call('Browser.close'),delay(1000)])}catch{}}
 ws?.close();if(proc.exitCode===null)proc.kill();await delay(400);rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
