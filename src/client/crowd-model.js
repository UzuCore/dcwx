import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,Bone,Skeleton,SkinnedMesh,Group,Mesh,MeshBasicMaterial,MeshToonMaterial,SphereGeometry,CylinderGeometry,DataTexture,RedFormat,NearestFilter,BackSide,DoubleSide,PlaneGeometry,Color} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Original, smoothly blended humanoid. The SDF and joint rig are authored
// here; no external geometry, weights, animation, or textures are included.
const blend=(a,b,k)=>{const h=Math.max(k-Math.abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ease=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
function ellipsoid(x,y,z,rx,ry,rz){
 // All samples are in a tiny, fixed model-space box. Direct squared norms
 // avoid Math.hypot's overflow/underflow normalization on each SDF sample.
 const a=x/rx,b=y/ry,c=z/rz,d=a/rx,e=b/ry,f=c/rz;
 const k0=Math.sqrt(a*a+b*b+c*c),k1=Math.sqrt(d*d+e*e+f*f);
 return k1>1e-8?k0*(k0-1)/k1:-Math.min(rx,ry,rz);
}
function capsule(x,y,z,ax,ay,az,bx,by,bz,r0,r1){
 const dx=bx-ax,dy=by-ay,dz=bz-az;
 const t=clamp(((x-ax)*dx+(y-ay)*dy+(z-az)*dz)/(dx*dx+dy*dy+dz*dz),0,1);
 const u=x-ax-dx*t,v=y-ay-dy*t,w=z-az-dz*t;
 return Math.sqrt(u*u+v*v+w*w)-(r0+(r1-r0)*t);
}
const arm=(x,y,z)=>capsule(Math.abs(x),y,z,.32,1.42,0,.46,.91,.035,.144,.135);
const leg=(x,y,z)=>capsule(Math.abs(x),y,z,.175,.69,0,.196,.19,.055,.168,.151);
function surface(x,y,z){
 // Round, slightly pear-shaped torso, neck buried in the head, no clothes.
 const torso=ellipsoid(x,y-1.065,z,.387,.593,.292);
 const head=ellipsoid(x,y-1.905,z-.004,.445,.437,.414);
 return blend(blend(blend(torso,leg(x,y,z),.145),arm(x,y,z),.095),head,.13);
}
const offsets=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const tetra=[[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
// Indexed marching tetrahedra with analytical-gradient normals. Build once
// per scene, and share the resulting skinned mesh geometry across all walkers.
export function makeBodyGeometry(){
 const nx=18,ny=31,nz=14,step=.08,x0=-nx*step/2,y0=-.085,z0=-nz*step/2;
 const sx=nx+1,sy=ny+1,grid=new Float32Array(sx*sy*(nz+1));
 const index=(i,j,k)=>i+sx*(j+sy*k);
 for(let k=0;k<=nz;k++)for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++)grid[index(i,j,k)]=surface(x0+i*step,y0+j*step,z0+k*step);
 const verts=[],normals=[],indices=[],weights=[],joints=[],edgeCache=new Map();
 function edge(a,b,points,ids,values){
  const key=Math.min(ids[a],ids[b])*grid.length+Math.max(ids[a],ids[b]);
  if(edgeCache.has(key))return edgeCache.get(key);
  const t=values[a]/(values[a]-values[b]),p=points[a],q=points[b],x=p[0]+(q[0]-p[0])*t,y=p[1]+(q[1]-p[1])*t,z=p[2]+(q[2]-p[2])*t;
  const n=.001,dx=surface(x+n,y,z)-surface(x-n,y,z),dy=surface(x,y+n,z)-surface(x,y-n,z),dz=surface(x,y,z+n)-surface(x,y,z-n),len=Math.sqrt(dx*dx+dy*dy+dz*dz)||1;
  const vi=verts.length/3;verts.push(x,y,z);normals.push(dx/len,dy/len,dz/len);
  // Smooth skinning in shoulder, neck and hip regions. Joint order:
  // root, head, left arm, right arm, left leg, right leg.
  const h=ease(1.48,1.76,y),armWeight=ease(.265,.45,Math.abs(x))*(1-ease(1.42,1.62,y))*ease(.69,.88,y);
  const l=(1-ease(.57,.82,y))*(1-armWeight),head=h*(1-armWeight)*(1-l),body=Math.max(0,1-armWeight-l-head);
  joints.push(0,1,x<0?2:3,x<0?4:5);weights.push(body,head,armWeight,l);
  edgeCache.set(key,vi);return vi;
 }
 function triangle(a,b,c){
  if(a===b||a===c||b===c)return;
  const ai=a*3,bi=b*3,ci=c*3,ux=verts[bi]-verts[ai],uy=verts[bi+1]-verts[ai+1],uz=verts[bi+2]-verts[ai+2],vx=verts[ci]-verts[ai],vy=verts[ci+1]-verts[ai+1],vz=verts[ci+2]-verts[ai+2];
  const dx=uy*vz-uz*vy,dy=uz*vx-ux*vz,dz=ux*vy-uy*vx;
  if(dx*dx+dy*dy+dz*dz===0)return;
  if(dx*normals[ai]+dy*normals[ai+1]+dz*normals[ai+2]<0)indices.push(a,c,b);else indices.push(a,b,c);
 }
 const stride=sx*sy;
 for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  const id=index(i,j,k),ids=[id,id+1,id+1+sx,id+sx,id+stride,id+stride+1,id+stride+sx+1,id+stride+sx];
  let mask=0;for(let n=0;n<8;n++)if(grid[ids[n]]<0)mask|=1<<n;
  if(mask===0||mask===255)continue;
  const v=ids.map(id=>grid[id]);
  const points=offsets.map(([a,b,c])=>[x0+(i+a)*step,y0+(j+b)*step,z0+(k+c)*step]);
  for(const t of tetra){
   const inside=t.filter(n=>v[n]<0),outside=t.filter(n=>v[n]>=0);
   if(inside.length===0||inside.length===4)continue;
   const e=(a,b)=>edge(a,b,points,ids,v);
   if(inside.length===1)triangle(...outside.map(b=>e(inside[0],b)));
   else if(inside.length===3)triangle(...inside.map(a=>e(a,outside[0])));
   else{
    const a=e(inside[0],outside[0]),b=e(inside[0],outside[1]),c=e(inside[1],outside[0]),d=e(inside[1],outside[1]);
    triangle(a,b,c);triangle(b,d,c);
   }
  }
 }
 const mesh=new BufferGeometry();
 mesh.setAttribute('position',new Float32BufferAttribute(verts,3));mesh.setAttribute('normal',new Float32BufferAttribute(normals,3));
 mesh.setAttribute('skinIndex',new Uint16BufferAttribute(joints,4));mesh.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));mesh.setIndex(indices);mesh.computeBoundingSphere();
 return mesh;
}

const palette=[0xf5f3eb,0xf5f3eb,0xf4c96e,0x85a6b8,0xc65d4e];
export const shirtPalette=[0x111111];
// The garment is evaluated in bind-pose coordinates. Its collar, sleeves
// and hem remain in the same place on the body as the bones animate.
export function shirtField(x,y,z){
 const ax=Math.abs(x);
 const hem=.81+.025*ease(.27,.4,ax);
 const cuff=hem+(1.20-hem)*ease(.30,.46,ax);
 const collar=1.46+.115*ease(.10,.32,ax)-.035*ease(.05,.25,z);
 return Math.min(y-cuff,collar-y);
}
// A slightly raised fabric silhouette uses the exact same skin weights and
// triangle connectivity. This avoids a second clothing mesh clipping into
// a swinging arm and does not add per-character draw calls.
// All variants share the same immutable normals, skin weights and indices.
// Only their positions differ; the variants are always disposed together.
function positionVariant(body){
 const g=new BufferGeometry();g.setIndex(body.index);
 for(const [name,attribute] of Object.entries(body.attributes))g.setAttribute(name,name==='position'?attribute.clone():attribute);
 return g;
}
function clothedGeometry(body){
 const g=positionVariant(body),pos=g.attributes.position,n=g.attributes.normal;
 g.setAttribute('shirtRest',body.attributes.position);
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),d=.032*ease(-.015,.075,shirtField(x,y,z));
  pos.setXYZ(i,x+n.getX(i)*d,y+n.getY(i)*d,z+n.getZ(i)*d);
 }
 g.computeBoundingSphere();return g;
}
function outlineGeometry(body){
 const outline=positionVariant(body),pos=outline.attributes.position,n=outline.attributes.normal;
 for(let i=0;i<pos.count;i++)pos.setXYZ(i,pos.getX(i)+.022*n.getX(i),pos.getY(i)+.022*n.getY(i),pos.getZ(i)+.022*n.getZ(i));
 outline.computeBoundingSphere();return outline;
}
function shirtMaterial(color,gradientMap){
 const material=new MeshToonMaterial({color:palette[0],gradientMap});
 material.onBeforeCompile=shader=>{
  shader.uniforms.cbShirtColor={value:new Color(color)};
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec3 shirtRest;\nvarying vec3 cbShirtRest;').replace('#include <begin_vertex>','#include <begin_vertex>\ncbShirtRest=shirtRest;');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 cbShirtRest;\nuniform vec3 cbShirtColor;').replace('#include <color_fragment>',`#include <color_fragment>
    float cbAx=abs(cbShirtRest.x);
    float cbHem=.81+.025*smoothstep(.27,.4,cbAx);
    float cbCuff=mix(cbHem,1.20,smoothstep(.30,.46,cbAx));
    float cbCollar=1.46+.115*smoothstep(.10,.32,cbAx)-.035*smoothstep(.05,.25,cbShirtRest.z);
    float cbField=min(cbShirtRest.y-cbCuff,cbCollar-cbShirtRest.y);
    float cbAA=max(fwidth(cbField)*.45,.004);
    float cbCover=smoothstep(-cbAA,cbAA,cbField);
    float cbEdge=1.0-smoothstep(.014-cbAA,.035+cbAA,cbField);
    diffuseColor.rgb=mix(diffuseColor.rgb,cbShirtColor*(1.0-.28*cbEdge),cbCover);
   `);
 };
 material.customProgramCacheKey=()=> 'cb-shirt-v1';
 return material;
}
export function walkerShirt(index){
 // Every visible gutter has at least one shirt, including two-walker
 // narrow desktop gutters. Alternate shirts with the original figures.
 return index%2===0?0:null;
}
// A real cap, not a hair-shaped hemisphere flush with the head. The
// crown is raised above the forehead; the bill extends forward (+Z).
function makeHat(){
 const crown=new SphereGeometry(1,24,12,0,Math.PI*2,0,Math.PI/2);
 crown.scale(.392,.275,.366);crown.translate(0,.73,.004);
 const band=new CylinderGeometry(.392,.378,.055,24);
 band.scale(1,1,.94);band.translate(0,.703,.004);
 const bill=new CylinderGeometry(.36,.36,.037,24);
 bill.scale(1,1,1.06);bill.translate(0,.685,.30);
 const hat=mergeGeometries([crown,band,bill]);
 crown.dispose();band.dispose();bill.dispose();
 return hat;
}
export function createModelResources(){
 const body=makeBodyGeometry(),outline=outlineGeometry(body),shirtBody=clothedGeometry(body),shirtOutline=outlineGeometry(shirtBody);
 const gradient=new DataTexture(new Uint8Array([175,211,244,255]),4,1,RedFormat);gradient.minFilter=gradient.magFilter=NearestFilter;gradient.generateMipmaps=false;gradient.needsUpdate=true;
 const materials=palette.map(color=>new MeshToonMaterial({color,gradientMap:gradient}));
 const shirts=shirtPalette.map(color=>shirtMaterial(color,gradient));
 const ink=new MeshBasicMaterial({color:0x282923,side:BackSide}),eyeMaterial=new MeshBasicMaterial({color:0x20211d}),hatMaterial=new MeshToonMaterial({color:0x191919,gradientMap:gradient});
 // Both fixed eyes share a single geometry and a single draw call.
 const eyes=[-.103,.103].map(x=>{
  const g=new SphereGeometry(.035,8,6);g.scale(.9,1.05,.48);
  g.translate(x,1.943-1.53,.004+.414*Math.sqrt(1-(x/.445)**2-(.038/.437)**2));return g;
 });
 const eyeGeometry=mergeGeometries(eyes);for(const g of eyes)g.dispose();
 const hatGeometry=makeHat();
 const shadowGeometry=new PlaneGeometry(1.5,.95);
 // Analytic soft ground-contact shadow: no external image or shadow map.
 const shadowMaterial=new MeshBasicMaterial({color:0x555555,transparent:true,opacity:.08,depthWrite:false,side:DoubleSide});
 shadowMaterial.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 cbUv;').replace('#include <begin_vertex>','#include <begin_vertex>\ncbUv=uv;');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 cbUv;').replace('#include <opaque_fragment>','diffuseColor.a *= 1.0-smoothstep(0.05,1.0,length((cbUv-0.5)*2.0));\n#include <opaque_fragment>');
 };
 return {body,outline,shirtBody,shirtOutline,gradient,materials,shirts,ink,eyeMaterial,hatMaterial,eyeGeometry,hatGeometry,shadowGeometry,shadowMaterial,dispose(){
  for(const g of [body,outline,shirtBody,shirtOutline,eyeGeometry,hatGeometry,shadowGeometry])g.dispose();
  for(const m of [...materials,...shirts,ink,eyeMaterial,hatMaterial,shadowMaterial])m.dispose();
  gradient.dispose();
 }};
}
function bone(name,x,y,z,parent){
 const b=new Bone();b.name=name;b.position.set(x,y,z);if(parent)parent.add(b);return b;
}
export function createPerson(resources,color,shirt=null,individualShadow=true){
 const root=new Group(),dressed=shirt!==null,body=new SkinnedMesh(dressed?resources.shirtBody:resources.body,dressed?resources.shirts[0]:resources.materials[color]),outline=new SkinnedMesh(dressed?resources.shirtOutline:resources.outline,resources.ink);
 body.frustumCulled=false;body.castShadow=true;outline.frustumCulled=false;
 const pelvis=bone('body',0,0,0,body),head=bone('head',0,1.53,0,pelvis),leftArm=bone('left-arm',-.32,1.42,0,pelvis),rightArm=bone('right-arm',.32,1.42,0,pelvis),leftLeg=bone('left-leg',-.175,.69,0,pelvis),rightLeg=bone('right-leg',.175,.69,0,pelvis);
 const skeleton=new Skeleton([pelvis,head,leftArm,rightArm,leftLeg,rightLeg]);
 root.add(body,outline);root.updateMatrixWorld(true);body.bind(skeleton);outline.bind(skeleton,body.bindMatrix);
 const eyes=new Mesh(resources.eyeGeometry,resources.eyeMaterial);eyes.name='eyes';head.add(eyes);
 if(color===1){const hat=new Mesh(resources.hatGeometry,resources.hatMaterial);hat.name='cap';hat.castShadow=true;head.add(hat)}
 const group=new Group();
 if(individualShadow){
  const shadow=new Mesh(resources.shadowGeometry,resources.shadowMaterial);
  shadow.rotation.x=-Math.PI/2;shadow.position.y=.008;shadow.renderOrder=-1;group.add(shadow);
 }
 group.add(root);
 return {group,root,head,leftArm,rightArm,leftLeg,rightLeg,pelvis,skeleton,shirt:dressed?0:null,dispose(){skeleton.dispose()}};
}
export function posePerson(p,phase,amount){
 const t=phase*Math.PI*2,s=Math.sin(t),c=Math.cos(t);
 p.leftLeg.rotation.x=s*.49*amount;p.rightLeg.rotation.x=-s*.49*amount;
 // Euler setters each recompute the bound quaternion. Apply the two axes
 // together (same order, same Y, identical final pose) once per arm/head.
 p.leftArm.rotation.set(-s*.37*amount,p.leftArm.rotation.y,-.045*amount);
 p.rightArm.rotation.set(s*.37*amount,p.rightArm.rotation.y,.045*amount);
 p.pelvis.rotation.z=c*.028*amount;
 p.root.position.y=(.022+.045*Math.abs(s))*amount;
 p.head.rotation.set(-.025+c*.027*amount,p.head.rotation.y,-c*.018*amount);
}
