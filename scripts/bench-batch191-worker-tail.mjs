// Read-only Pages tail probe. Only synthetic prefetch GETs with our unique
// request marker are collected; raw events, headers and logs are never printed.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {PAGES_HOST,resolvePagesProject} from './pages-target.mjs';
const cli=resolve('node_modules/wrangler/bin/wrangler.js'),base='https://'+PAGES_HOST,project=resolvePagesProject(cli);
const deployment=process.argv.find(x=>x.startsWith('--deployment='))?.slice(13)??'';
assert.ok(/^https:\/\/[a-f0-9]{8}\.dcwxx\.pages\.dev\/?$/.test(deployment),'Pass the verified production deployment alias');
const marker='cb-bench-'+randomBytes(12).toString('hex');
const paths=['/health','/','/board/free','/search?q=patch','/board/patch/post/93'];
const rows=Object.fromEntries(paths.map(p=>[p,[]]));
const http=Object.fromEntries(paths.map(p=>[p,[]]));
const rounds=Number(process.argv.find(x=>x.startsWith('--rounds='))?.slice(9)??11);
assert.ok(Number.isInteger(rounds)&&rounds>=3&&rounds<=21);
const eventKeys=new Set();
let stopped=false,exitCode=null,buffer='',depth=0,start=-1,quoted=false,escaped=false;
const child=spawn(process.execPath,[cli,'pages','deployment','tail',deployment,'--project-name',project,'--environment','production','--format','json','--method','GET','--header','X-CloudBoard-Bench: '+marker],{cwd:resolve('.wrangler/pages-live'),windowsHide:true,stdio:['ignore','pipe','pipe']});
let diagnostic='';child.stderr.setEncoding('utf8');child.stderr.on('data',s=>{if(/authentication|unauthorized|forbidden|permission/i.test(s))diagnostic='auth or permission';else if(/filter|header/i.test(s))diagnostic='filter';else if(/project|deployment/i.test(s))diagnostic='project or deployment';else if(/connect|network|socket/i.test(s))diagnostic='connection';else if(s.trim()&&!diagnostic)diagnostic='other CLI error'});
child.once('exit',code=>{stopped=true;exitCode=code});
child.once('error',()=>{stopped=true});
function accept(v){
 const request=v.event?.request;if(!request||request.method!=='GET'||typeof request.url!=='string')return;
 const headers=request.headers??{},token=Object.entries(headers).find(([k])=>k.toLowerCase()==='x-cloudboard-bench')?.[1];
 if(token!==marker)return;
 const url=new URL(request.url),path=url.pathname+url.search;if(url.origin!==base||!Object.hasOwn(rows,path))return;
 for(const k of Object.keys(v))eventKeys.add(k);
 const metric=(...xs)=>xs.find(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0)??null;
 rows[path].push({cpu:metric(v.cpuTime,v.cpuTimeMs,v.event?.cpuTime,v.event?.cpuTimeMs),wall:metric(v.wallTime,v.wallTimeMs,v.event?.wallTime,v.event?.wallTimeMs)});
}
child.stdout.setEncoding('utf8');
child.stdout.on('data',chunk=>{
 // Wrangler may output multiline JSON. Track braces only outside strings.
 for(const c of chunk){
  if(start===-1){if(c!=='{')continue;start=0;buffer='{';depth=1;quoted=escaped=false;continue}
  buffer+=c;
  if(buffer.length>1024*1024){start=-1;buffer='';depth=0;continue}
  if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue}
  if(c==='"'){quoted=true;continue}
  if(c==='{')depth++;else if(c==='}')depth--;
  if(depth===0){try{accept(JSON.parse(buffer))}catch{}start=-1;buffer=''}
 }
});
try{
 await delay(3500);
 if(!stopped){
  const request=async path=>{const start=performance.now(),r=await fetch(base+path,{redirect:'manual',headers:{'Sec-Purpose':'prefetch','X-CloudBoard-Bench':marker},signal:AbortSignal.timeout(15000)}),ttfb=performance.now()-start;await r.arrayBuffer();assert.equal(r.status,200,path);return ttfb};
  // Wait for a filtered health event before collecting the actual samples.
  for(let i=0;i<8&&!stopped&&!rows['/health'].length;i++){await request('/health');await delay(650)}
  if(rows['/health'].length){
   await delay(800);rows['/health'].length=0;
   for(let i=0;i<rounds&&!stopped;i++)for(const path of paths.map((_,j)=>paths[(i+j)%paths.length])){
    http[path].push(await request(path));await delay(150);
   }
   await delay(4000);
  }
 }
 const median=a=>a.length?a.sort((x,y)=>x-y)[Math.floor(a.length/2)]:null;
 const p95=a=>a.length?a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1]:null;
 console.log(JSON.stringify({rounds,tailExited:stopped,tailExitCode:exitCode,diagnostic:diagnostic||null,eventKeys:[...eventKeys],paths:Object.fromEntries(paths.map(p=>{const a=rows[p],cpu=a.map(x=>x.cpu).filter(x=>x!==null),wall=a.map(x=>x.wall).filter(x=>x!==null);return [p,{events:a.length,cpuSamples:cpu.length,cpuMedianMs:median(cpu),cpuP95Ms:p95(cpu),wallSamples:wall.length,wallMedianMs:median(wall),wallP95Ms:p95(wall),httpSamples:http[p].length,httpMedianMs:median(http[p]),httpP95Ms:p95(http[p])}]}))}));
}finally{if(!stopped)child.kill();await Promise.race([new Promise(ok=>child.once('close',ok)),delay(1500)])}
