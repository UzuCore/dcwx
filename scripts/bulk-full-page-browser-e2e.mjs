// Local-only QA; requires tests/fixtures/bulk-full-page.sql.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-bulk-page-browser-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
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

 const credentials=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
 await nav('/login');
 await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(credentials.username)+";f.elements.password.value="+JSON.stringify(credentials.password)+";f.requestSubmit();return true})()");
 await wait("location.pathname==='/admin'&&document.readyState==='complete'");
 const sel='input[type=checkbox][name^="bulk_"]',all='[data-bulk-all]';
 const ids=()=>ev("Array.from(document.querySelectorAll("+JSON.stringify(sel+":checked")+")).map(e=>Number(e.name.slice(5))).sort((a,b)=>a-b)");
 const total=()=>ev("document.querySelectorAll("+JSON.stringify(sel)+").length");
 const toggle=()=>ev("document.querySelector('[data-bulk-all]').click();true");
 const verify=async(n)=>check('all '+n+' visible posts selected and counted',(await ids()).length===n&&await ev("document.querySelector('[data-bulk-all]').checked&&document.querySelector('[data-bulk-count]').textContent.startsWith('"+n+" / "+n+"')"));
 await nav('/board/qa-bulk-full');
 check('list has 50 eligible rows',await total()===50);
 await toggle();await verify(50);const selected=await ids();
 await ev("document.querySelector("+JSON.stringify(sel)+").click();true");
 check('partial selection reflects 49 of 50',await ev("document.querySelector('[data-bulk-all]').indeterminate&&document.querySelector('[data-bulk-count]').textContent.startsWith('49 / 50')"));
 await toggle();await verify(50);await toggle();
 check('clear all', (await ids()).length===0);
 await width(390);await wait('innerWidth===390');await toggle();await verify(50);
 check('mobile page does not overflow',await ev("document.documentElement.scrollWidth<=innerWidth+1"));
 await width(1366);await wait('innerWidth===1366');
 await ev("document.querySelector('button[name=action][value=move]').click();true");
 await wait("location.pathname==='/admin/posts/bulk/preview'&&document.querySelector('select[name=target_id]')");
 const dest=await ev("Array.from(document.querySelector('select[name=target_id]').options).find(e=>e.textContent==='QA Full Destination')?.value");
 check('destination offered',!!dest);
 await ev("(()=>{const f=document.querySelector('select[name=target_id]').form;f.elements.target_id.value="+JSON.stringify(dest)+";f.requestSubmit();return true})()");
 await wait("document.querySelector('form[action=\"/admin/posts/bulk/apply\"]')");
 const snapshot=await ev("JSON.parse(document.querySelector('input[name=snapshot]').value).map(x=>x[0]).sort((a,b)=>a-b)");
 assert.deepEqual(snapshot,selected);check('all 50 selected rows included in review',snapshot.length===50);
 const apply=async()=>{await ev("(()=>{const f=document.querySelector('form[action=\"/admin/posts/bulk/apply\"]');f.elements.confirm.checked=true;f.requestSubmit();return true})()");await wait("location.pathname==='/admin/posts/bulk/apply'&&document.querySelector('h1')?.textContent==='일괄 작업 완료'")};
 await apply();await nav('/board/qa-bulk-full');check('only five unselected posts remain',await total()===5);
 await nav('/board/qa-bulk-destination');check('50 posts moved to destination gallery',await total()===50);
 await toggle();await verify(50);assert.deepEqual(await ids(),selected);
 await ev("document.querySelector('button[name=action][value=trash]').click();true");await wait("document.querySelector('form[action=\"/admin/posts/bulk/apply\"]')");
 check('trash review includes all 50',await ev("JSON.parse(document.querySelector('input[name=snapshot]').value).length===50"));await apply();
 await nav('/board/qa-bulk-destination');check('gallery is empty after deletion',await total()===0);
 await nav('/admin/posts?trash=1&board_id='+dest);
 check('50 posts present in trash',await total()===50);await toggle();await verify(50);assert.deepEqual(await ids(),selected);
 await ev("document.querySelector('[data-bulk-select]').requestSubmit();true");
 await wait("document.querySelector('form[action=\"/admin/posts/bulk/apply\"]')");await apply();
 await nav('/board/qa-bulk-destination');check('all 50 restored',await total()===50);
 console.log('Full page browser '+count+' passed');
}finally{
 ws?.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
