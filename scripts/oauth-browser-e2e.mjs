// Native browser forms, not synthetic Origin headers. Loopback fixture only.
// Intercept provider navigations before sending any network request.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
const base=process.env.CB_UI_BASE||'http://127.0.0.1:8794';
assert.match(base,/^http:\/\/127\.0\.0\.1:\d{1,5}$/);
const creds=JSON.parse(readFileSync(process.env.CB_UI_CREDS||'.wrangler/e2e/private/initial-admin.json','utf8'));
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
if(!chrome)throw Error('Chromium required');
const profile=mkdtempSync(join(tmpdir(),'cb-oauth-browser-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','about:blank'],{stdio:'ignore'});
const providers={google:{id:'1234567890-browser-fixture.apps.googleusercontent.com',host:'https://accounts.google.com'},naver:{id:'browser-naver-fixture',host:'https://nid.naver.com'},kakao:{id:'c'.repeat(32),host:'https://kauth.kakao.com'}};
let ws,call,count=0;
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
   if(u.origin!==base){outbound.push({origin:u.origin,path:u.pathname,callback:u.searchParams.get('redirect_uri'),referer:Object.entries(request.headers).find(([k])=>k.toLowerCase()==='referer')?.[1]||''});void call('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:Buffer.from('<h1>Intercepted provider</h1>').toString('base64')});}
   else {if(request.method==='POST')posts.push({path:u.pathname,origin:Object.entries(request.headers).find(([k])=>k.toLowerCase()==='origin')?.[1]||''});void call('Fetch.continueRequest',{requestId})}
  }
  if(r.method==='Network.responseReceived'&&r.params.type==='Document'){const u=new URL(r.params.response.url);if(u.origin===base)responses.push({path:u.pathname,status:r.params.response.status,policy:Object.entries(r.params.response.headers).find(([k])=>k.toLowerCase()==='referrer-policy')?.[1]||''})}
 });
 call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Browser script failed');return r.result.value};
 const wait=async expression=>{const end=Date.now()+10000;while(Date.now()<end){try{if(await ev(expression))return}catch{}await delay(80)}throw Error('Browser condition failed: '+expression)};
 const nav=async path=>{await ev('window.__cbNavigating=true');await call('Page.navigate',{url:base+path});await wait('!window.__cbNavigating&&location.pathname==='+JSON.stringify(path)+"&&document.readyState==='complete'")};
 const submit=async expression=>{await ev('window.__cbNavigating=true;'+expression);await wait("!window.__cbNavigating&&document.readyState==='complete'")};
 const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
 await call('Page.enable');await call('Network.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
 await nav('/login');
 await submit("(()=>{const f=document.querySelector('form[action=\"/login\"]');f.elements.account.value="+JSON.stringify(creds.username)+";f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()");
 check('native admin login',await ev("location.pathname==='/admin'"));
 for(const [p,c] of Object.entries(providers)){
  await nav('/admin/social');
  const formPath='/admin/social/'+p,secret='browser-fixture-'+p+'-secret';
  const expr="(()=>{const f=document.querySelector('form[action=\""+formPath+"\"]');f.elements.client_id.value="+JSON.stringify(c.id)+";f.elements.client_secret.value="+JSON.stringify(secret)+";f.querySelector('input[type=checkbox][name=enabled]').checked=true;f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()";
  await submit(expr);
  const request=posts.filter(x=>x.path===formPath).at(-1);
  check(p+' native save Origin is same-origin ('+(request?.origin||'absent')+')',request?.origin===base);
  check(p+' native save returns settings',await ev("location.pathname==='/admin/social'&&!!document.querySelector('form[action=\""+formPath+"\"]')"));
  check(p+' full secret visible in administrator form',await ev("document.querySelector('form[action=\""+formPath+"\"]').elements.client_secret.value==="+JSON.stringify(secret)));
 }
 // An administrator must explicitly link the current local account, not
 // silently obtain a privileged session based on an email address.
 const adminLink='/admin/social/google/link';
 await nav(adminLink);
 check('admin Google linking form has no redundant consent checkbox',await ev("!!document.querySelector('form[action=\""+adminLink+"\"] input[name=google_email]')&&!document.querySelector('form[action=\""+adminLink+"\"] input[type=checkbox]')"));
 const before=outbound.length;
 await submit("(()=>{const f=document.querySelector('form[action=\""+adminLink+"\"]');f.elements.google_email.value='browser-admin@invalid.test';f.elements.password.value="+JSON.stringify(creds.password)+";f.requestSubmit()})()");
 check('admin native link Origin is same-origin',posts.filter(x=>x.path===adminLink).at(-1)?.origin===base);
 check('admin link reaches intercepted Google authorization',outbound.slice(before).some(x=>x.origin===providers.google.host&&x.callback===base+'/auth/google/callback'&&!x.referer));
 // Clear only this isolated browser's cookies (not a user's profile).
 await call('Network.clearBrowserCookies');
 for(const [p,c] of Object.entries(providers)){
  await nav('/login');
  const path='/auth/'+p;
  check(p+' no login consent checkbox',await ev("!document.querySelector('form[action=\""+path+"\"] input[type=checkbox]')"));
  await submit("(()=>{const f=document.querySelector('form[action=\""+path+"\"]');f.requestSubmit()})()");
  check(p+' native login Origin is same-origin',posts.filter(x=>x.path===path).at(-1)?.origin===base);
  check(p+' browser reaches intercepted authorization endpoint',outbound.some(x=>x.origin===c.host&&x.callback===base+path+'/callback'&&!x.referer));
 }
 console.log('PASS '+count+' native OAuth browser checks');
}finally{
 if(call&&ws?.readyState===1){try{await Promise.race([call('Browser.close'),delay(1000)])}catch{}}
 ws?.close();if(proc.exitCode===null)proc.kill();await delay(400);
 try{rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:200})}catch{console.warn('Isolated browser profile cleanup failed')}
}
