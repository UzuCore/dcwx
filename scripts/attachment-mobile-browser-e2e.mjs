// Local-only browser verification. Requires attachment-mobile.sql fixture.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
assert.ok(chrome,'Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-attachment-mobile-')),proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
let ws,count=0;
try{
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+15000;let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');try{port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0])||0}catch(e){if(!['ENOENT','EBUSY','EPERM'].includes(e.code))throw e}if(!port)await delay(100)}
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.text)});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const wait=async expression=>{const end=Date.now()+15000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path.split('?')[0])+"&&document.readyState==='complete'&&!!document.querySelector('main')")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 const width=async n=>{await call('Emulation.setDeviceMetricsOverride',{width:n,height:1000,deviceScaleFactor:1,mobile:false});await wait('innerWidth==='+n)};
 await call('Page.enable');await call('Runtime.enable');
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await width(1366);await nav('/board/free');
 const path=await ev("Array.from(document.querySelectorAll('a')).find(a=>a.textContent.trim()==='QA mobile attachments').getAttribute('href')");
 assert.match(path,/^\/board\/free\/post\/\d+$/);
 const inspect=admin=>ev("(()=>{const root=document.documentElement,t=document.querySelector('.attachment-list'),r=t.getBoundingClientRect(),rows=[...t.querySelectorAll('tbody tr')],mobile=innerWidth<=640,rect=e=>e.getBoundingClientRect(),fits=e=>rect(e).left>=r.left-1&&rect(e).right<=r.right+1,admin="+admin+";const items=rows.map(row=>{const n=row.querySelector('[data-attachment=name]'),s=row.querySelector('[data-attachment=size]'),m=row.querySelector('[data-attachment=manage]'),b=m?.querySelector('button'),a=n.querySelector('a');return {ok:fits(n)&&fits(s)&&n.scrollWidth<=n.clientWidth+1&&s.scrollWidth<=s.clientWidth+1&&n.textContent.length>0&&(!a||fits(a))&&(!admin||b&&fits(b)&&b.textContent==='삭제'&&rect(b).height>=(mobile?39:33))&&(admin?!!m:!m)&&(!mobile||rect(n).bottom<=rect(s).top+1&&(!b||rect(n).bottom<=rect(b).top+1&&rect(s).right<=rect(b).left+1)),name:n.textContent.length,button:!!b}});return {ok:root.scrollWidth<=root.clientWidth+1&&t.scrollWidth<=t.clientWidth+1&&t.querySelector('table').scrollWidth<=t.clientWidth+1&&rows.length===2&&items.every(x=>x.ok)&&items[0].name>100&&document.querySelector('.post-body table th[colspan=\"2\"]')?.textContent==='Table title'&&!t.textContent.includes('QA saved description'),items}})()");
 for(const admin of [false,true]){
  if(admin){
   const credentials=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
   await nav('/login');
   await ev("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(credentials.username)+";f.elements.password.value="+JSON.stringify(credentials.password)+";f.requestSubmit();return true})()");
   await wait("location.pathname==='/admin'&&document.readyState==='complete'");
   check('actual administrator authentication in isolated local database',true);
  }
  await nav(path);
  for(const mode of ['light','dark']){
   if(!await ev("document.documentElement.dataset.mode==="+JSON.stringify(mode)))await ev("document.querySelector('#cb-appearance').click()");
   await wait("document.documentElement.dataset.mode==="+JSON.stringify(mode));
   for(const size of [320,390,640,641,768,1366,1920]){
    await width(size);
    const result=await inspect(admin);
    check((admin?'admin ':'guest ')+mode+' '+size+'px '+JSON.stringify(result),result.ok);
    if(size===390&&admin){
     await ev("document.querySelector('.attachment-list').scrollIntoView({block:'center'})");await delay(100);
     const shot=await call('Page.captureScreenshot',{format:'jpeg',quality:85,captureBeyondViewport:false});
     writeFileSync('.wrangler/e2e/ui-attachment-admin-'+mode+'.jpg',Buffer.from(shot.data,'base64'));
    }
   }
  }
  if(admin){
   await width(320);
   await ev("document.querySelector('.attachment-list button').click()");
   await wait("!!document.querySelector('dialog.delete-confirm[open]')");
   check('attachment deletion remains confirmed',await ev("document.querySelector('.delete-confirm button[value=cancel]')===document.activeElement"));
   await ev("document.querySelector('.delete-confirm button[value=cancel]').click()");
   await wait("!document.querySelector('dialog.delete-confirm')");
   check('cancel preserves attachments',await ev("document.querySelectorAll('.attachment-list tbody tr').length===2"));
  }
 }
 check('no uncaught browser errors',errors.length===0);
 console.log('Attachment mobile browser '+count+' passed');
}finally{
 ws?.close();if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}
 rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
