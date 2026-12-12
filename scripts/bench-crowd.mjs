// Compare the same model against the last release, without network or GPU.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as current from '../src/client/crowd-model.js';
const baseline=process.argv[2]??'83b5576304dd415822ca7c23feba62775360f529';
assert.match(baseline,/^[0-9a-f]{7,40}$/);
mkdirSync('.wrangler',{recursive:true});
const dir=mkdtempSync(resolve('.wrangler/crowd-bench-'));
try{
 const path=join(dir,'baseline.mjs');
 writeFileSync(path,execFileSync('git',['show',baseline+':src/client/crowd-model.js']));
 const old=await import(pathToFileURL(path).href);
 const a=old.makeBodyGeometry(),b=current.makeBodyGeometry();
 assert.deepEqual(b.index.array,a.index.array);
 let maxDelta=0;
 for(const name of ['position','normal','skinIndex','skinWeight']){
  const x=a.attributes[name].array,y=b.attributes[name].array;
  assert.equal(x.length,y.length);
  for(let i=0;i<x.length;i++)maxDelta=Math.max(maxDelta,Math.abs(x[i]-y[i]));
 }
 assert.ok(maxDelta<.00001,'model geometry and weights unchanged');
 a.dispose();b.dispose();
 const times=[[],[]],mods=[old,current];
 for(let warm=0;warm<4;warm++)for(const m of mods)m.createModelResources().dispose();
 for(let i=0;i<21;i++)for(const k of i%2?[1,0]:[0,1]){
  const t=performance.now(),r=mods[k].createModelResources();times[k].push(performance.now()-t);r.dispose();
 }
 const result=times.map(a=>a.sort((x,y)=>x-y)[10]);
 function counts(m){
  const r=m.createModelResources(),people=Array.from({length:24},(_,i)=>m.createPerson(r,i%5,i%2?null:0));
  let meshes=0,shadowCasters=0;
  for(const p of people){p.group.traverse(o=>{if(o.isMesh){meshes++;if(o.castShadow)shadowCasters++}});p.dispose()}
  r.dispose();return {meshes,shadowCasters};
 }
 const before=counts(old),after=counts(current);
 console.log(JSON.stringify({samples:21,modelMaxAttributeDelta:maxDelta,medianMs:{before:result[0],after:result[1]},improvementPercent:(1-result[1]/result[0])*100,drawMeshes24:{before,after}},null,2));
}finally{rmSync(dir,{recursive:true,force:true})}
