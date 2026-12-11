// Synthetic HTML and offline file inventory benchmark. No real data or network.
import {performance} from 'node:perf_hooks';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fixtureDump,fixtureConfig,post,comment} from '../tests/fixtures/gnuboard5.mjs';
import {convertGnuboard5} from './gnuboard5-convert.mjs';
import {inventoryGnuboard5} from './gnuboard5-files.mjs';
const median=values=>Number(values.slice(1).sort((a,b)=>a-b)[1].toFixed(2));
const boards=Array.from({length:20},(_,b)=>({table:'board'+b,rows:Array.from({length:250},(_,i)=>{
 const id=i*4+1;
 return [post(id,{wr_option:'html1',wr_comment:3,wr_subject:'Synthetic title '+id,wr_content:'<p>Historical <b>formatted</b> text 한글</p><ul><li>One</li><li>Two</li></ul>'}),comment(id+1,id),comment(id+2,id,{wr_comment_reply:'A'}),comment(id+3,id,{wr_comment_reply:'B'})];
}).flat()}));
const config={...fixtureConfig(boards.map(b=>b.table)),html_mode:'safe'},dump=fixtureDump({boards});
const richMs=[];
for(let i=0;i<4;i++){
 const start=performance.now(),result=convertGnuboard5(dump,config);richMs.push(performance.now()-start);
 assert.equal(result.report.complete,true);assert.equal(result.report.exportable,true);assert.equal(result.report.rich_posts,5000);
}
const dir=mkdtempSync(join(tmpdir(),'g5-bench-files-'));
try{
 const n=400,data=Buffer.alloc(65536,37),rows=[],files=[];
 mkdirSync(join(dir,'free'));
 for(let i=1;i<=n;i++){
  rows.push(post(i,{wr_file:1}));files.push({bo_table:'free',wr_id:i,bf_file:'file-'+i+'.bin',bf_source:'original-'+i+'.bin',bf_filesize:data.length});
  writeFileSync(join(dir,'free','file-'+i+'.bin'),data);
 }
 const fdump=fixtureDump({boards:[{table:'free',rows}],files}),c=fixtureConfig(),meta=[],hash=[];
 for(let i=0;i<4;i++){
  let start=performance.now();const m=inventoryGnuboard5(fdump,c);meta.push(performance.now()-start);assert.equal(m.files.length,n);
  start=performance.now();const h=inventoryGnuboard5(fdump,c,dir);hash.push(performance.now()-start);assert.equal(h.complete,true);assert.equal(h.verified_bytes,n*data.length);
 }
 console.log(JSON.stringify({rich_posts:5000,comments:15000,rich_convert_ms:median(richMs),attachment_files:n,attachment_bytes:n*data.length,metadata_inventory_ms:median(meta),local_hash_inventory_ms:median(hash),hash_buffer_bytes:65536}));
}finally{rmSync(dir,{recursive:true,force:true})}
