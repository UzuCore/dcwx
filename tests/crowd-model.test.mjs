import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createModelResources,createPerson,posePerson} from '../src/client/crowd-model.js';

test('original crowd mesh is closed, connected, bounded and smoothly weighted',()=>{
 const resources=createModelResources(),g=resources.body;
 try{
  const n=g.attributes.position.count,triangles=g.index.array;
  assert.ok(n>1000&&n<5000&&triangles.length/3<10000);
  const adj=Array.from({length:n},()=>[]),edges=new Map();
  for(let i=0;i<triangles.length;i+=3){
   for(let j=0;j<3;j++){const a=triangles[i+j],b=triangles[i+(j+1)%3];assert.notEqual(a,b);assert.ok(a<n&&b<n);const key=Math.min(a,b)*n+Math.max(a,b);edges.set(key,(edges.get(key)||0)+1);adj[a].push(b);adj[b].push(a)}
  }
  assert.ok([...edges.values()].every(v=>v===2),'closed manifold');
  const seen=new Set([0]),queue=[0];for(let i=0;i<queue.length;i++)for(const j of adj[queue[i]])if(!seen.has(j)){seen.add(j);queue.push(j)}
  assert.equal(seen.size,n,'single continuous body surface');
  const w=g.attributes.skinWeight,j=g.attributes.skinIndex;
  for(let i=0;i<n;i++){
   const values=[w.getX(i),w.getY(i),w.getZ(i),w.getW(i)];
   assert.ok(values.every(v=>v>=0&&v<=1)&&Math.abs(values.reduce((a,b)=>a+b,0)-1)<1e-5);
   assert.ok([j.getX(i),j.getY(i),j.getZ(i),j.getW(i)].every(v=>v>=0&&v<6));
  }
  g.computeBoundingBox();const size=g.boundingBox.getSize(new Vector3());
  assert.ok(size.y>2.2&&size.y<2.5&&size.x<1.25&&size.z<.9);
  assert.equal(resources.outline.index.count,g.index.count);
 }finally{resources.dispose()}
});
test('walkers have independent rigs, opposing arms and legs, idle and outline bindings',()=>{
 const resources=createModelResources(),a=createPerson(resources,0),b=createPerson(resources,3);
 try{
  posePerson(a,.25,1);a.group.updateMatrixWorld(true);
  assert.ok(a.leftLeg.rotation.x>.4&&a.rightLeg.rotation.x<-.4);
  assert.ok(a.leftArm.rotation.x<-.3&&a.rightArm.rotation.x>.3);
  assert.equal(b.leftLeg.rotation.x,0);
  assert.equal(a.root.children[0].skeleton,a.root.children[1].skeleton);
  assert.notEqual(a.skeleton,b.skeleton);
  posePerson(a,0,0);assert.equal(a.root.position.y,0);assert.equal(a.leftLeg.rotation.x,0);
 }finally{a.dispose();b.dispose();resources.dispose()}
});
