import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Vector3,DirectionalLight,Matrix4} from 'three';
import {createModelResources,createPerson,posePerson,shirtField,shirtPalette,walkerShirt} from '../src/client/crowd-model.js';
import {fitCrowdShadow,crowdSunPosition,crowdShadowOpacity,contactShadowMatrix,headerAtlasBounds} from '../src/client/crowd-3d.js';

test('document header atlas contains only eligible regions without resizing when scrolling',()=>{
 assert.equal(headerAtlasBounds([{x:0,y:0,w:99,h:100},{x:20,y:0,w:110,h:87}]),null);
 assert.deepEqual(headerAtlasBounds([{x:8,y:10,w:300,h:115},{x:640,y:10,w:220,h:115}]),{x:8,y:10,w:852,h:115});
 assert.deepEqual(headerAtlasBounds([{x:8,y:10,w:300,h:115},{x:640,y:10,w:99,h:115}]),{x:8,y:10,w:300,h:115});
});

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
  assert.equal(a.head.children.filter(o=>o.isMesh&&o.name==='eyes').length,1);
  assert.ok(a.head.getObjectByName('eyes').geometry===resources.eyeGeometry);
  assert.equal(a.root.children[0].skeleton,a.root.children[1].skeleton);
  assert.notEqual(a.skeleton,b.skeleton);
  posePerson(a,0,0);assert.equal(a.root.position.y,0);assert.equal(a.leftLeg.rotation.x,0);
 }finally{a.dispose();b.dispose();resources.dispose()}
});
test('short-sleeved shirts have distinct collars, sleeves and hems with the original skinning',()=>{
 const resources=createModelResources(),a=createPerson(resources,0,0),b=createPerson(resources,1,1);
 try{
  assert.ok(shirtField(0,1.12,.29)>0,'torso fabric');
  assert.ok(shirtField(0,1.52,.25)<0,'collar remains bare');
  assert.ok(shirtField(0,.72,.28)<0,'hem leaves legs bare');
  assert.ok(shirtField(.48,1.32,.05)>0&&shirtField(.48,1.04,.05)<0,'upper sleeve and exposed forearm');
  const g=resources.shirtBody,base=resources.body;
  assert.deepEqual(g.index.array,base.index.array);
  assert.deepEqual(g.attributes.skinWeight.array,base.attributes.skinWeight.array);
  assert.deepEqual(g.attributes.skinIndex.array,base.attributes.skinIndex.array);
  assert.deepEqual(g.attributes.shirtRest.array,base.attributes.position.array);
  let raised=0;
  for(let i=0;i<g.attributes.position.count;i++){
   const p=new Vector3().fromBufferAttribute(g.attributes.position,i),q=new Vector3().fromBufferAttribute(base.attributes.position,i);
   const offset=p.distanceTo(q);assert.ok(offset<=.03201);
   if(offset>.02)raised++;
  }
  assert.ok(raised>100);
  assert.equal(a.root.children[0].geometry,g);
  assert.equal(a.root.children[1].geometry,resources.shirtOutline);
  assert.equal(a.root.children[0].skeleton,a.root.children[1].skeleton);
  assert.equal(a.root.children[0].material,b.root.children[0].material);
  assert.deepEqual(shirtPalette,[0x111111]);
  assert.equal(b.shirt,0,'old shirt colors normalize to black');
  assert.equal(a.head.getObjectByName('cap'),undefined);
  const cap=b.head.getObjectByName('cap');
  assert.ok(cap&&cap.geometry===resources.hatGeometry);
  assert.ok(cap.castShadow&&a.root.children[0].castShadow&&!a.root.children[1].castShadow);
  assert.equal(cap.material.color.getHex(),0x191919);
  cap.geometry.computeBoundingBox();
  assert.ok(cap.geometry.boundingBox.max.z>.67,'bill extends beyond forehead');
  assert.ok(cap.geometry.boundingBox.max.y>1,'raised crown above head');
  for(let i=0;i<shirtPalette.length;i++){
   const shader={uniforms:{},vertexShader:'#include <common>\n#include <begin_vertex>',fragmentShader:'#include <common>\n#include <color_fragment>'};
   resources.shirts[i].onBeforeCompile(shader);
   assert.equal(shader.uniforms.cbShirtColor.value.getHex(),shirtPalette[i]);
   assert.match(shader.fragmentShader,/cbCuff/);
  }
  for(const count of [2,3,8,12]){
   const choices=Array.from({length:count},(_,i)=>walkerShirt(i));
   assert.equal(choices.filter(x=>x!==null).length,Math.ceil(count/2));
   assert.ok(choices.every(x=>x===null||x>=0&&x<shirtPalette.length));
  }
 }finally{a.dispose();b.dispose();resources.dispose()}
});
test('directional shadow frustum encloses walkers, caps and gutter ground',()=>{
 const light=new DirectionalLight();
 light.position.set(...crowdSunPosition);
 const length=Math.hypot(light.position.x,light.position.z)/light.position.y;
 const previous=Math.hypot(92,30)/100;
 assert.ok(Math.abs(length/previous-.7)<.00001,'cast is 30 percent shorter than dev57');
 assert.equal(crowdShadowOpacity,.13,'shadow opacity is unchanged');
 assert.ok(Math.abs(light.position.x/light.position.z-92/30)<.00001,'shadow direction is unchanged');
 try{
  for(const [w,h] of [[2.5,45],[11,50],[45,120]]){
   fitCrowdShadow(light,w,h);
   const camera=light.shadow.camera;
   camera.updateMatrixWorld(true);
   for(const x of [-w-2,w+2])for(const y of [-.1,3.2])for(const z of [-h-2,h+2]){
    const v=new Vector3(x,y,z).project(camera);
    assert.ok(Math.max(Math.abs(v.x),Math.abs(v.y),Math.abs(v.z))<=1.00001);
   }
  }
 }finally{light.shadow.dispose();light.dispose()}
});
test('derived meshes share immutable buffers and instanced contacts preserve transforms',()=>{
 const r=createModelResources(),a=createPerson(r,1,0),b=createPerson(r,1,0,false);
 try{
  for(const g of [r.outline,r.shirtBody,r.shirtOutline]){
   assert.equal(g.index,r.body.index);
   for(const key of ['normal','skinWeight','skinIndex'])assert.equal(g.attributes[key],r.body.attributes[key]);
   assert.notEqual(g.attributes.position,r.body.attributes.position);
  }
  assert.equal(r.shirtBody.attributes.shirtRest,r.body.attributes.position);
  assert.equal(b.group.children.length,1);
  a.group.position.set(2,0,5);a.group.rotation.y=1.6;a.group.scale.setScalar(1.13);a.group.updateMatrixWorld(true);
  const old=a.group.children[0].matrixWorld;
  const next=contactShadowMatrix(a.group,new Matrix4());
  assert.ok(old.elements.every((v,i)=>Math.abs(v-next.elements[i])<1e-10));
 }finally{a.dispose();b.dispose();r.dispose()}
});
