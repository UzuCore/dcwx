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
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 const width=n=>call('Emulation.setDeviceMetricsOverride',{width:n,height:900,deviceScaleFactor:1,mobile:false});
 const setMode=async mode=>{if(!await ev("document.documentElement.dataset.mode==="+JSON.stringify(mode)))await ev("document.querySelector('#cb-appearance').click()");await wait("document.documentElement.dataset.mode==="+JSON.stringify(mode))};
 const buttonStyle=selector=>ev("(()=>{const a=document.querySelector("+JSON.stringify(selector)+");if(!a)return null;const s=getComputedStyle(a);return {bg:s.backgroundColor,fg:s.color,radius:s.borderTopLeftRadius,border:s.borderTopWidth,borderColor:s.borderTopColor,weight:s.fontWeight,shadow:s.boxShadow}})()");
 const fits=()=>ev("document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('main .board-sort a.btn,main .board-categories a.btn,main .google-signin')].every(a=>{const r=a.getBoundingClientRect();return r.width>0&&r.left>=-1&&r.right<=innerWidth+1})");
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
 if(process.argv.includes('--public-controls')){
  for(const mode of ['light','dark']){
   for(const size of [320,390,1366]){
    await width(size);await nav('/board/free');await setMode(mode);
    const active=await buttonStyle('.board-sort a.active'),inactive=await buttonStyle('.board-sort a.secondary');
    assert.ok(active&&inactive);
    check('board categories share button style '+mode+' '+size,JSON.stringify(active)===JSON.stringify(await buttonStyle('.board-categories a.active'))&&JSON.stringify(inactive)===JSON.stringify(await buttonStyle('.board-categories a.secondary'))&&await fits());
    await nav('/account/messages');
    check('mailbox shares button style '+mode+' '+size,JSON.stringify(active)===JSON.stringify(await buttonStyle('.message-navigation a.active'))&&JSON.stringify(inactive)===JSON.stringify(await buttonStyle('.message-navigation nav a.secondary'))&&await fits());
    for(const path of ['/latest','/latest-comments']){
     await nav(path);
     check(path+' shared buttons '+mode+' '+size,JSON.stringify(active)===JSON.stringify(await buttonStyle('main .board-sort a.active'))&&JSON.stringify(inactive)===JSON.stringify(await buttonStyle('main .board-sort a.secondary'))&&await fits());
    }
    await nav('/search');
    const searchStyle=await buttonStyle('main form[action="/search"] button[type="submit"]'),searchFits=await fits();
    check('search submit uses shared primary style '+mode+' '+size+' '+JSON.stringify({active,searchStyle,searchFits}),JSON.stringify(active)===JSON.stringify(searchStyle)&&searchFits);
   }
  }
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
 if(process.argv.includes('--public-controls')){
  for(const mode of ['light','dark'])for(const size of [320,390,1366]){
   await width(size);
   for(const path of ['/login','/auth/google']){
    await nav(path);await setMode(mode);
    const info=await ev("(()=>{const b=document.querySelector('main .google-signin'),i=b?.querySelector('img');if(!b||!i)return null;const s=getComputedStyle(b),r=b.getBoundingClientRect();return {background:s.backgroundColor,foreground:s.color,loaded:i.complete&&i.naturalWidth>0,local:new URL(i.src).origin===location.origin,width:i.width,height:i.height,buttonHeight:r.height,form:b.closest('form')?.getAttribute('action'),label:b.textContent.trim()}})()");
    check(path+' Google colors, local logo and native form '+mode+' '+size,info&&info.background===(mode==='light'?'rgb(255, 255, 255)':'rgb(19, 19, 20)')&&info.foreground===(mode==='light'?'rgb(31, 31, 31)':'rgb(227, 227, 227)')&&info.loaded&&info.local&&info.width===18&&info.height===18&&info.buttonHeight>=42&&info.form==='/auth/google'&&info.label==='Google 로그인'&&await fits());
   }
  }
 }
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
