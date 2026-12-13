// Deterministic local CPU microbenchmarks, not a browser or D1 latency claim.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {deflateSync,crc32} from 'node:zlib';
import {decodeStoredPhoto} from '../src/profile-photo.ts';
import {inspectRaster} from '../src/images.ts';
import {profilePhoto} from '../tests/fixtures/profile-photo.mjs';
import {createModelResources,createPerson,posePerson} from '../src/client/crowd-model.js';
function sample(fn,iterations=1000){
 for(let i=0;i<3;i++)for(let j=0;j<iterations;j++)fn(j);
 const times=[];for(let i=0;i<15;i++){const start=performance.now();for(let j=0;j<iterations;j++)fn(j);times.push((performance.now()-start)/iterations)}
 return +times.sort((a,b)=>a-b)[7].toFixed(6);
}
// Real, deterministic grayscale PNG, using the old validated legacy read
// format. No user images or new dependencies are needed for this benchmark.
function png(side){
 const header=Buffer.alloc(13);header.writeUInt32BE(side,0);header.writeUInt32BE(side,4);header[8]=8;header[9]=0;
 let state=1234567;const pixels=Buffer.alloc(side*(side+1));
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){state=(Math.imul(state,1664525)+1013904223)>>>0;pixels[y*(side+1)+1+x]=state>>>24}
 const chunk=(kind,data)=>{const type=Buffer.from(kind),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([size,type,data,crc])};
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
function priorPhoto(value,mime){
 if(value.length<32||value.length>43692||value.length%4!==0||!/^([A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))return null;
 const data=Uint8Array.from(atob(value),c=>c.charCodeAt(0));if(data.length>32768||btoa(String.fromCharCode(...data))!==value)return null;
 const info=inspectRaster(data);return info&&info.mime===mime&&info.width<=256&&info.height<=256?data:null;
}
for(const [value,mime] of [[profilePhoto,'image/webp'],[png(40),'image/png'],[png(128),'image/png']]){
 assert.deepEqual(decodeStoredPhoto(value,mime),priorPhoto(value,mime));
 const before=sample(()=>priorPhoto(value,mime)),after=sample(()=>decodeStoredPhoto(value,mime));
 console.log(JSON.stringify({kind:'photo',bytes:Buffer.from(value,'base64').length,before_ms:before,after_ms:after}));
}
function priorPose(p,phase,amount){
 const t=phase*Math.PI*2,s=Math.sin(t),c=Math.cos(t);
 p.leftLeg.rotation.x=s*.49*amount;p.rightLeg.rotation.x=-s*.49*amount;
 p.leftArm.rotation.x=-s*.37*amount;p.rightArm.rotation.x=s*.37*amount;
 p.leftArm.rotation.z=-.045*amount;p.rightArm.rotation.z=.045*amount;
 p.pelvis.rotation.z=c*.028*amount;p.root.position.y=(.022+.045*Math.abs(s))*amount;
 p.head.rotation.x=-.025+c*.027*amount;p.head.rotation.z=-c*.018*amount;
}
const r=createModelResources(),people=Array.from({length:24},(_,i)=>createPerson(r,i%5,i%2?0:null));
try{
 const a=people[0],b=people[1],bones=['leftLeg','rightLeg','leftArm','rightArm','pelvis','head'];
 for(let i=0;i<100;i++){priorPose(a,i/100,i%4/3);posePerson(b,i/100,i%4/3);for(const key of bones)assert.deepEqual(a[key].quaternion.toArray(),b[key].quaternion.toArray());assert.equal(a.root.position.y,b.root.position.y);}
 const run=fn=>i=>{for(let j=0;j<people.length;j++)fn(people[j],((i+j)%100)/100,.85)};
 console.log(JSON.stringify({kind:'pose',people:people.length,before_ms:sample(run(priorPose)),after_ms:sample(run(posePerson))}));
}finally{people.forEach(p=>p.dispose());r.dispose()}
