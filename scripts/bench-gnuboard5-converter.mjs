// Maximum supported synthetic Gnuboard5 text batch. No real user data.
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {fixtureDump,fixtureConfig,post,comment} from '../tests/fixtures/gnuboard5.mjs';
import {convertGnuboard5,discoverGnuboard5} from './gnuboard5-convert.mjs';
const boards=Array.from({length:20},(_,b)=>({table:'board'+b,rows:Array.from({length:250},(_,i)=>{
 const id=i*4+1;
 return [post(id,{wr_comment:3,wr_subject:'Synthetic title '+id,wr_content:'Historical text fixture 한글'}),comment(id+1,id),comment(id+2,id,{wr_comment_reply:'A'}),comment(id+3,id,{wr_comment_reply:'B'})];
}).flat()}));
const config=fixtureConfig(boards.map(b=>b.table)),dump=fixtureDump({boards});
const samples=[],catalogSamples=[];let result;
for(let i=0;i<4;i++){
 let t=performance.now();const catalog=discoverGnuboard5(dump,'g5_');catalogSamples.push(performance.now()-t);assert.equal(catalog.boards.length,20);
 t=performance.now();result=convertGnuboard5(dump,config);samples.push(performance.now()-t);
 assert.equal(result.report.complete,true);assert.equal(result.report.exportable,true);assert.deepEqual(result.report.included,{boards:20,posts:5000,comments:15000,authors:2});
}
const median=a=>Number(a.slice(1).sort((x,y)=>x-y)[1].toFixed(2));
console.log(JSON.stringify({boards:20,posts:5000,comments:15000,dump_bytes:Buffer.byteLength(dump),output_bytes:Buffer.byteLength(JSON.stringify(result.legacy)),catalog_median_ms:median(catalogSamples),convert_and_validate_median_ms:median(samples),rows_per_second:Math.round(20000/(median(samples)/1000)),observed_js_heap_mib:Number((process.memoryUsage().heapUsed/1048576).toFixed(2))}));
