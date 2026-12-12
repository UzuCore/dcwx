// Native workerd FixedLengthStream and isolated R2: real 20 MB streaming
// plus failure/cancellation. Never accesses a remote bucket or D1.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
const {Miniflare}=wr('miniflare'),{build}=wr('esbuild');
const date=JSON.parse(readFileSync('wrangler.jsonc','utf8')).compatibility_date;
const size=20000000,chunkSize=65536;
const source=`
import {putAttachmentStream} from './src/storage.ts';
const size=${size},chunkSize=${chunkSize};
function source(n){let offset=0;return new ReadableStream({pull(c){if(offset===n){c.close();return}const count=Math.min(chunkSize,n-offset),bytes=new Uint8Array(count);for(let i=0;i<count;i++)bytes[i]=(offset+i)%251;offset+=count;c.enqueue(bytes)}})}
const prior=async(bucket,key,stream,bytes)=>{
 const fixed=new FixedLengthStream(bytes);
 const [stored]=await Promise.all([bucket.put(key,fixed.readable,{storageClass:'Standard',httpMetadata:{contentType:'application/octet-stream'}}),stream.pipeTo(fixed.writable,{signal:AbortSignal.timeout(300000)})]);
 return stored;
};
export default {async fetch(_req,env){
 const result={samples:[[],[]],hashes:[],failure:{under:false,over:false,canceled:false}};
 try{
  for(let round=0;round<3;round++)for(const k of round%2?[1,0]:[0,1]){
   const key='fixture-'+k,start=performance.now(),object=await (k?putAttachmentStream:prior)(env.FILES,key,source(size),size);
   result.samples[k].push(performance.now()-start);
   if(object?.size!==size)throw Error('R2 size mismatch');
   const stored=await env.FILES.get(key);if(stored?.size!==size)throw Error('R2 read mismatch');
   const digest=new crypto.DigestStream('SHA-256');await stored.body.pipeTo(digest);
   const hash=Array.from(new Uint8Array(await digest.digest),b=>b.toString(16).padStart(2,'0')).join('');
   result.hashes.push(hash);await env.FILES.delete(key);
  }
  for(const [kind,n] of [['under',1023],['over',1025]]){
   try{await putAttachmentStream(env.FILES,'fixture-'+kind,source(n),1024)}catch{result.failure[kind]=true}
   if(await env.FILES.head('fixture-'+kind))throw Error('Malformed upload was persisted');
  }
  let canceled=false;
  const endless=new ReadableStream({pull(c){c.enqueue(new Uint8Array(64))},cancel(){canceled=true}});
  try{await putAttachmentStream({put:async()=>{throw Error('injected R2 failure')}},'fixture-fail',endless,size)}catch{}
  for(let i=0;i<20&&!canceled;i++)await new Promise(r=>setTimeout(r,5));
  result.failure.canceled=canceled;
  result.remaining=(await env.FILES.list()).objects.length;
  return Response.json(result);
 }finally{await env.FILES.delete(['fixture-0','fixture-1','fixture-under','fixture-over'])}
}};
`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'ts'},bundle:true,format:'esm',platform:'neutral',write:false});
const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,logRequests:false,enableDevRegistry:false,workers:[{config:{name:'storage-runtime-fixture',compatibilityDate:date,manifest:{mainModule:'worker.mjs',modules:{'worker.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},env:{FILES:{type:'r2',name:'fixture-only'}}},dev:{unsafeRegisterWorker:false}}]});
try{
 const h=createHash('sha256');
 for(let offset=0;offset<size;offset+=chunkSize){const b=Buffer.allocUnsafe(Math.min(chunkSize,size-offset));for(let i=0;i<b.length;i++)b[i]=(offset+i)%251;h.update(b)}
 const expected=h.digest('hex'),response=await mf.dispatchFetch('http://localhost/');
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.hashes.length,6);assert.ok(result.hashes.every(v=>v===expected));
 assert.deepEqual(result.failure,{under:true,over:true,canceled:true});assert.equal(result.remaining,0);
 const med=a=>a.slice().sort((x,y)=>x-y)[1],before=med(result.samples[0]),after=med(result.samples[1]);
 console.log(JSON.stringify({bytesPerTransfer:size,verifiedTransfers:6,hashMatch:true,failure:result.failure,remaining:result.remaining,medianMs:{before,after},improvementPercent:before>0?(1-after/before)*100:null},null,2));
}finally{await mf.dispose()}
