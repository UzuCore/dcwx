// Local browser smoke test; never targets a remote site or an existing browser profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794';
const candidates=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean);
const chrome=candidates.find(p=>existsSync(p));if(!chrome)throw Error('Set CHROME_PATH to a Chromium executable');
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
const profile=mkdtempSync(resolve('.wrangler/e2e/editor-browser-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--disable-default-apps','about:blank'],{stdio:'ignore'});
let ws;
try{
 const deadline=Date.now()+18000;
 while(!existsSync(resolve(profile,'DevToolsActivePort'))){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Isolated browser startup failed');await delay(100);}
 const port=Number(readFileSync(resolve(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const target=targets.find(t=>t.type==='page');assert.ok(target);
 ws=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
 let sequence=0;const pending=new Map(),errors=[],failed=[];
 ws.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.id){const p=pending.get(data.id);if(p){pending.delete(data.id);data.error?p.reject(Error(data.error.message)):p.resolve(data.result);}}else if(data.method==='Runtime.exceptionThrown'){errors.push(data.params.exceptionDetails.text);}else if(data.method==='Log.entryAdded'&&data.params.entry.level==='error'){errors.push(data.params.entry.text);}else if(data.method==='Network.responseReceived'&&data.params.response.url.startsWith(base)&&data.params.response.status>=400){failed.push(data.params.response.status+' '+new URL(data.params.response.url).pathname);} });
 function call(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
 async function evalJS(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
 async function waitFor(expression,ms=12000){const until=Date.now()+ms;while(Date.now()<until){try{const x=await evalJS(expression);if(x)return x;}catch{}await delay(120);}throw Error('Browser assertion timed out: '+expression+'; errors: '+JSON.stringify(errors.slice(-8))+'; HTTP: '+JSON.stringify(failed.slice(-8)));}
 await call('Page.enable');await call('Runtime.enable');await call('Network.enable');await call('Log.enable');
 // Authenticate using only disposable local E2E credentials.
 await call('Page.navigate',{url:base+'/login'});
 await waitFor("document.querySelector('input[name=account]')!==null");
 await evalJS("(()=>{document.querySelector('input[name=account]').value="+JSON.stringify(creds.username)+";document.querySelector('input[name=password]').value="+JSON.stringify(creds.password)+";document.querySelector('form[action=\"/login\"]').requestSubmit();return true;})()");
 await waitFor("location.pathname==='/admin'&&document.readyState==='complete'");
 await call('Page.navigate',{url:base+'/board/free/write'});
 const init=await waitFor("(()=>{const t=window.tinymce?.get('cb-post-body');return t?.initialized&&document.getElementById('cb-body-format')?.value==='html'&&t.getContainer()?.querySelector('.tox-toolbar__primary,.tox-toolbar,.tox-toolbar-overlord')?{version:tinymce.majorVersion+'.'+tinymce.minorVersion,language:t.options.get('language'),status:document.getElementById('cb-editor-status').textContent,readonly:t.mode.isReadOnly()}:null})()");
 assert.equal(init.version,'8.11.1');assert.equal(init.language,'ko-KR');assert.equal(init.readonly,false);assert.ok(init.status.includes('8.11.1'));
 console.log('PASS TinyMCE '+init.version+' Korean toolbar initialized');
 await evalJS("(()=>{const e=tinymce.get('cb-post-body');e.setContent('<p><strong>Browser QA format</strong></p>');document.querySelector('input[name=title]').value='Browser QA editor';document.querySelector('form[action=\"/board/free/write\"]').requestSubmit();return true;})()");
 const written=await waitFor("location.pathname.startsWith('/board/free/post/')&&document.querySelector('.rich-body strong')?.textContent==='Browser QA format'?location.pathname:null");
 console.log('PASS actual editor form submit and rich body render');
 await call('Page.navigate',{url:base+written+'/edit'});
 await waitFor("(()=>{const e=window.tinymce?.get('cb-post-body');return e?.initialized&&e.getContent().includes('<strong>Browser QA format</strong>')})()");
 console.log('PASS editor edit restores formatted content');
 const relevant=errors.filter(x=>!x.includes('favicon.ico'));
 if(relevant.length)console.log('Browser console diagnostics: '+JSON.stringify(relevant.slice(-8)));
 if(failed.filter(x=>!x.endsWith('/favicon.ico')).length)throw Error('Asset failures: '+JSON.stringify(failed));
}finally{
 if(ws)ws.close();
 proc.kill();
 await delay(500);
 // Test data is inside the already isolated E2E state; outer cleanup removes it.
}
