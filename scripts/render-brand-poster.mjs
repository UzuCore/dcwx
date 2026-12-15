// Reproducible offline first-frame poster from the actual live 3D scene.
// Run from the engine root with its pinned Three.js dependency and Chromium.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {brainPalette,whiteBrainPalette} from './brand-palette.mjs';
const req=createRequire(import.meta.url),wr=createRequire(req.resolve('wrangler/package.json')),{build}=wr('esbuild');
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(existsSync);
assert.ok(chrome,'Chromium required');
mkdirSync('.wrangler',{recursive:true});
const work=mkdtempSync(resolve('.wrangler','brand-poster-')),profile=mkdtempSync(join(tmpdir(),'cb-poster-'));
const proc=spawn(chrome,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','--disable-extensions','--disable-background-networking','--disable-component-update','--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader','about:blank'],{stdio:'ignore'});
let ws;
try{
 const svg=readFileSync('public/dcwx-brand.svg','utf8');
 const bundle=await build({stdin:{contents:'import {createRelayScene} from "./src/client/brand-relay-scene.js";window.ready=createRelayScene('+JSON.stringify(svg)+',2).then(s=>{window.relay=s;return true});',resolveDir:process.cwd(),sourcefile:'brand-poster.js'},bundle:true,write:false,format:'iife',target:'es2022',platform:'browser',minify:true});
 writeFileSync(join(work,'render.html'),'<!doctype html><meta charset="utf-8"><script>'+bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>');
 const marker=join(profile,'DevToolsActivePort'),deadline=Date.now()+20000;let port=0;
 while(!port){if(Date.now()>deadline||proc.exitCode!==null)throw Error('Browser startup failed');try{port=Number(readFileSync(marker,'utf8').split(/\r?\n/)[0])||0}catch(e){if(!['ENOENT','EBUSY','EPERM'].includes(e.code))throw e}if(!port)await delay(100)}
 const target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
 let id=0;const pending=new Map(),errors=[];
 ws.addEventListener('message',event=>{const v=JSON.parse(event.data);if(v.id){const p=pending.get(v.id);if(p){pending.delete(v.id);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}}else if(v.method==='Runtime.exceptionThrown')errors.push(v.params.exceptionDetails.exception?.description||v.params.exceptionDetails.text)});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 await call('Page.enable');await call('Runtime.enable');
 await call('Page.navigate',{url:pathToFileURL(join(work,'render.html')).href});
 const end=Date.now()+30000;
 while(!await ev('!!window.relay')){if(Date.now()>end||errors.length)throw Error('Scene initialization failed: '+errors.join(';'));await delay(80)}
 const palettes=await ev('Array.from([0,.25,.5,.75],p=>('+brainPalette.toString()+')(relay.draw(p)))');
 assert.ok(palettes.every(whiteBrainPalette),'Brain is not white throughout the loop: '+JSON.stringify(palettes));
 console.log('White brain palette at four phases: '+JSON.stringify(palettes));
 const result=await ev('(()=>{const s=relay,c=s.draw(0),p0=c.toDataURL("image/png"),moves=p0!==s.draw(.37).toDataURL(),loop=p0===s.draw(1).toDataURL();const cv=document.createElement("canvas");cv.width=c.width;cv.height=c.height;const ctx=cv.getContext("2d");ctx.drawImage(c,0,0);const p=ctx.getImageData(0,0,c.width,c.height).data;let l=c.width,r=-1,t=c.height,b=-1,opaque=0;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){if(p[(y*c.width+x)*4+3]>16){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);opaque++}}const original=new DOMParser().parseFromString('+JSON.stringify(svg)+',"image/svg+xml").documentElement;const groups=[...original.children].filter(n=>n.localName!=="title");const image=original.ownerDocument.createElementNS("http://www.w3.org/2000/svg","image");for(const [k,v] of Object.entries({x:14,y:8,width:193,height:179,href:p0}))image.setAttribute(k,v);original.insertBefore(image,groups[0]);groups.slice(0,3).forEach(n=>n.remove());const out=new XMLSerializer().serializeToString(original);return {svg:out,width:c.width,height:c.height,depth:s.depths[0],revision:s.revision,moves,loop,opaque,margin:Math.min(l,c.width-1-r,t,c.height-1-b)}})()');
 assert.equal(result.revision,'187');assert.equal(result.width,386);assert.equal(result.height,358);
 assert.ok(result.depth>80&&result.moves&&result.loop&&result.opaque>10000&&result.margin>=2,'Invalid rendered brain: '+JSON.stringify({...result,svg:undefined}));
 assert.ok(result.svg.includes('data:image/png;base64,')&&!result.svg.includes('<script')&&Buffer.byteLength(result.svg)<180000);
 assert.deepEqual(errors,[]);
 writeFileSync('public/dcwx-brand-poster.svg',result.svg+'\n');
 console.log(JSON.stringify({...result,svg:undefined,bytes:Buffer.byteLength(result.svg),sha256:createHash('sha256').update(result.svg+'\n').digest('hex')}));
}finally{
 ws?.close();
 if(proc.exitCode===null){proc.kill();await Promise.race([new Promise(ok=>proc.once('exit',ok)),delay(3000)])}
 rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
 rmSync(work,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
