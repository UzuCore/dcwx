import {WebGLRenderer,Scene,OrthographicCamera,AmbientLight,DirectionalLight,Mesh,PlaneGeometry,ShadowMaterial,PCFShadowMap,Vector3,InstancedMesh,Matrix4,DynamicDrawUsage} from 'three';
import {createModelResources,createPerson,posePerson,walkerShirt} from './crowd-model.js';
// The header and background share a single content-addressed Three.js module.
export {createRelayScene} from './brand-relay-scene.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),random=(a,b)=>a+Math.random()*(b-a);
const turn=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const tilt=Math.PI/5.4,vertical=Math.sin(tilt),pixelsPerUnit=18;
// Shorter cast by user request; retain the azimuth and opacity.
export const crowdSunPosition=[-64.4,100,-21];
export const crowdShadowOpacity=.13;
// Coplanar same-color contact shadows have commutative alpha composition.
export function contactShadowMatrix(group,target){
 group.updateMatrix();
 return target.copy(group.matrix).multiply(contactLocal);
}
const contactLocal=new Matrix4().makeRotationX(-Math.PI/2).setPosition(0,.008,0);
const chooseColor=()=>{const r=Math.random();return r<.70?0:r<.82?1:r<.90?2:r<.96?3:4};
// Fit the directional shadow camera to the actual gutter, including the
// highest hat and the cast-shadow padding, rather than the full viewport.
export function fitCrowdShadow(sun,halfW,halfH){
 sun.updateMatrixWorld(true);sun.target.updateMatrixWorld(true);
 sun.shadow.updateMatrices(sun);
 const camera=sun.shadow.camera,v=new Vector3();
 let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,near=Infinity,far=-Infinity;
 for(const x of [-halfW-2,halfW+2])for(const y of [-.1,3.2])for(const z of [-halfH-2,halfH+2]){
  v.set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
  left=Math.min(left,v.x);right=Math.max(right,v.x);bottom=Math.min(bottom,v.y);top=Math.max(top,v.y);near=Math.min(near,-v.z);far=Math.max(far,-v.z);
 }
 Object.assign(camera,{left:left-1,right:right+1,bottom:bottom-1,top:top+1,near:Math.max(.1,near-2),far:far+2});
 camera.updateProjectionMatrix();
}
const quietTalk=()=>({step:()=>new Map(),draw(){},position(){},dispose(){}});
export function headerAtlasBounds(regions){
 const valid=regions.filter(r=>r&&r.w>=100&&r.h>=88);
 if(!valid.length)return null;
 const x=Math.min(...valid.map(r=>r.x)),y=Math.min(...valid.map(r=>r.y));
 return {x,y,w:Math.max(...valid.map(r=>r.x+r.w))-x,h:Math.max(...valid.map(r=>r.y+r.h))-y};
}
export function createCrowd3d(layer,onLost,saved=[],createTalk=quietTalk,separate=()=>{},headerRegions=null,headerLayer=null){
 const canvas=document.createElement('canvas');canvas.setAttribute('data-crowd-webgl','');canvas.setAttribute('aria-hidden','true');
 const anchored=!!(headerRegions&&headerLayer);
 let headerCanvas=null,headerContext=null,atlas=null,regions=[];
 let renderer,resources,floorGeometry,floorMaterial,disposed=false,worlds=[],width=0,height=0,pixelRatio=1;
 const lost=event=>{event.preventDefault();if(!disposed)onLost()};
 canvas.addEventListener('webglcontextlost',lost);
 try{
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power',premultipliedAlpha:true,depth:true,stencil:false});
  if(!gl)throw new Error('WebGL2 unavailable');
  renderer=new WebGLRenderer({canvas,context:gl,alpha:true,antialias:true,powerPreference:'low-power'});
  renderer.setClearColor(0x000000,0);renderer.autoClear=false;renderer.sortObjects=true;renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFShadowMap;
  resources=createModelResources();
  floorGeometry=new PlaneGeometry(1,1);
  floorMaterial=new ShadowMaterial({color:0x555555,opacity:crowdShadowOpacity,depthWrite:false});
  layer.appendChild(canvas);
  if(anchored){
   headerCanvas=document.createElement('canvas');headerCanvas.setAttribute('data-crowd-header-atlas','');headerCanvas.setAttribute('aria-hidden','true');headerCanvas.width=headerCanvas.height=1;headerCanvas.hidden=true;
   headerContext=headerCanvas.getContext('2d',{alpha:true});
   if(!headerContext)throw new Error('Header canvas unavailable');
   headerLayer.appendChild(headerCanvas);
  }
 }catch(error){
  disposed=true;canvas.removeEventListener('webglcontextlost',lost);resources?.dispose();floorGeometry?.dispose();floorMaterial?.dispose();renderer?.dispose();renderer?.forceContextLoss();canvas.remove();
  headerCanvas?.remove();
  throw error;
 }
 const matrix=new Matrix4();
 const makeWorld=side=>{
  const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,.1,400);
  camera.position.set(0,200*vertical,200*Math.cos(tilt));camera.lookAt(0,0,0);
  scene.add(new AmbientLight(0xffffff,1.25));
  const sun=new DirectionalLight(0xfff7e8,1.45);
  sun.position.set(...crowdSunPosition);sun.castShadow=true;
  const header=side>=2;
  sun.shadow.mapSize.set(header?512:1024,header?512:1024);sun.shadow.bias=-.00018;sun.shadow.normalBias=.025;sun.shadow.radius=1.4;
  scene.add(sun,sun.target);
  const floor=new Mesh(floorGeometry,floorMaterial);
  floor.rotation.x=-Math.PI/2;floor.position.y=-.025;floor.receiveShadow=true;floor.frustumCulled=false;floor.renderOrder=-2;scene.add(floor);
  const contacts=new InstancedMesh(resources.shadowGeometry,resources.shadowMaterial,12);
  contacts.count=0;contacts.instanceMatrix.setUsage(DynamicDrawUsage);contacts.frustumCulled=false;contacts.renderOrder=-1;
  scene.add(contacts);
  return {scene,camera,sun,floor,contacts,people:[],talk:createTalk(side),side,header,x:0,y:0,w:0,h:0,visible:!header};
 };
 worlds=[makeWorld(0),makeWorld(1)];
 if(headerRegions)worlds.push(makeWorld(2),makeWorld(3));
 const marginFor=(world,scale)=>Math.min(world.header?Math.max(44,26*scale+6):26*scale+6,world.w/2,world.h/2);
 const footMin=(world,scale)=>world.header?Math.min(world.h-14,48*scale+17):marginFor(world,scale);
 const footMax=(world,scale)=>world.header?world.h-14:world.h-marginFor(world,scale);
 function makeWalker(world,index,count){
  const prior=saved[world.side]?.[index],shirt=prior?prior.shirt:walkerShirt(index),color=prior?.color??(index===1?1:shirt===null?chooseColor():Math.random()<.25?1:0),person=createPerson(resources,color,shirt,false),scale=prior?.scale??random(.90,1.13);
  person.group.scale.setScalar(scale);
  const margin=marginFor(world,scale),angle=world.header?(index%2?Math.PI:0)+random(-.3,.3):random(0,Math.PI*2);
  const p={...person,color,scale,x:clamp(prior?prior.x*world.w:random(margin,Math.max(margin,world.w-margin)),margin,world.w-margin),y:clamp(prior?prior.y*world.h:(index+.5)*world.h/count+random(-22,22),footMin(world,scale),footMax(world,scale)),angle:prior?.angle??angle,heading:prior?.heading??angle,speed:prior?.speed??random(12,24),phase:prior?.phase??Math.random(),amount:prior?.amount??1,rest:prior?.rest??0,until:prior?.until??random(3,8)};
  world.scene.add(person.group);return p;
 }
 function place(world,p){
  p.group.position.set((p.x-world.w/2)/pixelsPerUnit,0,(p.y-world.h/2)/(pixelsPerUnit*vertical));
  p.group.rotation.y=Math.atan2(Math.cos(p.heading),Math.sin(p.heading));
  posePerson(p,p.phase,p.amount);
 }
 function sizeWorld(world,x,w,h){
  const oldW=world.w,oldH=world.h;
  world.x=x;world.w=w;world.h=h;
  const halfW=w/(2*pixelsPerUnit),halfH=h/(2*pixelsPerUnit);
  Object.assign(world.camera,{left:-halfW,right:halfW,top:halfH,bottom:-halfH});
  world.camera.updateProjectionMatrix();
  const groundHalfH=halfH/vertical;
  world.floor.scale.set(halfW*2+4,groundHalfH*2+4,1);
  fitCrowdShadow(world.sun,halfW,groundHalfH);
  const count=world.header?(w<100||h<88?0:w>=300?4:w>=210?3:w>=128?2:1):(w<64||h<180?0:clamp(Math.round(w*h/30000),2,12));
  while(world.people.length>count){const p=world.people.pop();world.scene.remove(p.group);p.dispose()}
  for(const p of world.people){const margin=marginFor(world,p.scale);p.x=clamp(p.x/oldW*w,margin,w-margin);p.y=clamp(p.y/oldH*h,footMin(world,p.scale),footMax(world,p.scale));place(world,p)}
  while(world.people.length<count){const p=makeWalker(world,world.people.length,count);world.people.push(p);place(world,p)}
 }
 // Header pixels live on a native, document-scrolling canvas. Scrolling
 // only updates visibility; it never repositions or resizes the scenes.
 // Keep the old viewport mode for a cached controller using the stable alias.
 function configureAtlas(next){
  if(!anchored)return;
  atlas=next;
  headerCanvas.hidden=!atlas;
  if(!atlas){headerCanvas.width=headerCanvas.height=1;return}
  const w=Math.max(1,Math.round(atlas.w*pixelRatio)),h=Math.max(1,Math.round(atlas.h*pixelRatio));
  if(headerCanvas.width!==w||headerCanvas.height!==h){headerCanvas.width=w;headerCanvas.height=h}
  Object.assign(headerCanvas.style,{left:atlas.x+'px',top:atlas.y+'px',width:atlas.w+'px',height:atlas.h+'px'});
 }
 function syncHeader(geometry=false,nextRegions=null,nextAtlas=null){
  if(!headerRegions||disposed||!width||!height)return false;
  if(!anchored||geometry)regions=nextRegions??headerRegions();
  const offset=anchored?headerLayer.getBoundingClientRect().top:0;
  let changed=false;
  for(let i=0;i<2;i++){
   const w=worlds[i+2],r=regions[i]??{x:0,y:0,w:0,h:0};
   const visible=r.w>=100&&r.h>=88&&offset+r.y+r.h>0&&offset+r.y<height;
   const moved=w.x!==r.x||w.y!==r.y||w.visible!==visible||w.w!==r.w||w.h!==r.h;
   changed=changed||moved;
   if(w.w!==r.w||w.h!==r.h){if(w.people.length)snapshot();sizeWorld(w,r.x,r.w,r.h)}
   w.x=r.x;w.y=r.y;w.visible=visible;
   if(moved||geometry)w.talk.position?.(r,visible&&w.people.length>1);
  }
  if(geometry)configureAtlas(nextAtlas);
  return changed;
 }
 function resize(){
  const bounds=layer.getBoundingClientRect(),shell=document.querySelector('.public-shell')?.getBoundingClientRect();
  const nextWidth=Math.floor(bounds.width),nextHeight=Math.floor(bounds.height);
  if(!nextWidth||!nextHeight||!shell)return;
  // One shared context for the exterior gutters and two header worlds.
  // Include the small document canvas in the existing pixel budget.
  const gutterLeft=Math.max(0,Math.floor(shell.left-bounds.left)),gutterRight=Math.max(0,Math.floor(bounds.right-shell.right));
  const nextRegions=headerRegions?.()??[],nextAtlas=anchored?headerAtlasBounds(nextRegions):null;
  const nextRatio=Math.min(devicePixelRatio||1,1.25,Math.sqrt(1900000/(nextWidth*nextHeight+(nextAtlas?nextAtlas.w*nextAtlas.h:0))));
  if(nextWidth===width&&nextHeight===height&&nextRatio===pixelRatio&&gutterLeft===worlds[0].w&&gutterRight===worlds[1].w){if(syncHeader(true,nextRegions,nextAtlas))render(0);return}
  if(worlds.some(w=>w.people.length))snapshot();
  width=nextWidth;height=nextHeight;pixelRatio=nextRatio;
  renderer.setPixelRatio(pixelRatio);renderer.setSize(width,height,false);
  sizeWorld(worlds[0],0,gutterLeft,height);
  sizeWorld(worlds[1],width-gutterRight,gutterRight,height);
  syncHeader(true,nextRegions,nextAtlas);
  render(0);
 }
 function update(world,dt){
  const talking=world.talk.step(world.people,dt);
  for(const p of world.people){
   if(dt<=0)continue;
   if(talking.has(p)){
    p.heading+=turn(p.heading,talking.get(p))*Math.min(1,dt*6);
    p.amount*=Math.max(0,1-dt*9);if(p.amount<.005)p.amount=0;continue;
   }
   const margin=marginFor(world,p.scale);
   if(p.rest>0)p.rest=Math.max(0,p.rest-dt);
   else if((p.until-=dt)<=0){
    p.until=random(3.5,9);p.angle+=random(-1.2,1.2);
    if(Math.random()<.22)p.rest=random(.9,2.4);
   }
   p.heading+=turn(p.heading,p.angle)*Math.min(1,dt*4);
   p.amount+=(Number(p.rest<=0)-p.amount)*Math.min(1,dt*7);
   const dx=Math.cos(p.heading)*p.speed*dt*p.amount,dy=Math.sin(p.heading)*p.speed*dt*.72*p.amount;
   const nx=p.x+dx,ny=p.y+dy;
   if(nx<margin&&Math.cos(p.angle)<0||nx>world.w-margin&&Math.cos(p.angle)>0)p.angle=Math.PI-p.angle;
   const minY=footMin(world,p.scale),maxY=footMax(world,p.scale);
   if(ny<minY&&Math.sin(p.angle)<0||ny>maxY&&Math.sin(p.angle)>0)p.angle=-p.angle;
   p.x=clamp(nx,margin,world.w-margin);p.y=clamp(ny,minY,maxY);
   p.phase=(p.phase+dt*(.75+p.speed*.019)*p.amount)%1;
  }
  if(dt>0){separate(world.people,world.w,world.h,talking,dt,world.header);for(const p of world.people)place(world,p)}
  world.talk.draw(world.w,world.h);
 }
 function render(dt){
  if(disposed||!width||!height)return;
  // Draw the two header scenes into a bounded scratch strip of the shared
  // WebGL backbuffer (inside the unused center). Copy once to the header
  // canvas, then clear the scratch before the fixed canvas is composited.
  // Native browser scrolling moves that canvas and its bubbles together,
  // independent of the deliberately capped 24 FPS simulation.
  const copy=anchored&&atlas&&worlds.some(w=>w.header&&w.visible&&w.people.length);
  const sx=copy?Math.round(worlds[0].w*pixelRatio):0,sw=copy?headerCanvas.width:0,sh=copy?headerCanvas.height:0,sy=canvas.height-sh;
  if(copy&&(sy<0||sx+sw>Math.round((width-worlds[1].w)*pixelRatio)))throw new Error('Header scratch outside center');
  const physicalViewport=(x,y,w,h)=>renderer.setViewport(x/pixelRatio,y/pixelRatio,w/pixelRatio,h/pixelRatio);
  const physicalScissor=(x,y,w,h)=>renderer.setScissor(x/pixelRatio,y/pixelRatio,w/pixelRatio,h/pixelRatio);
  renderer.setScissorTest(false);renderer.setViewport(0,0,width,height);renderer.clear(true,true,false);
  renderer.setScissorTest(true);
  for(const w of worlds){
   if(!w.visible||!w.people.length||!w.w){w.talk.step(w.people,0);w.talk.draw(w.w,w.h);continue}
   update(w,dt);
   w.contacts.count=w.people.length;
   for(let i=0;i<w.people.length;i++)w.contacts.setMatrixAt(i,contactShadowMatrix(w.people[i].group,matrix));
   w.contacts.instanceMatrix.needsUpdate=true;
   if(anchored&&w.header){
    const x=sx+Math.round((w.x-atlas.x)*pixelRatio),top=Math.round((w.y-atlas.y)*pixelRatio),right=sx+Math.round((w.x+w.w-atlas.x)*pixelRatio),bottom=Math.round((w.y+w.h-atlas.y)*pixelRatio);
    const y=canvas.height-bottom,pw=right-x,ph=bottom-top;
    physicalViewport(x,y,pw,ph);physicalScissor(x,y,pw,ph);renderer.render(w.scene,w.camera);continue;
   }
   const y=height-w.y-w.h,clipY=Math.max(0,y),clipTop=Math.min(height,y+w.h);
   if(clipTop<=clipY)continue;
   renderer.setViewport(w.x,y,w.w,w.h);renderer.setScissor(w.x,clipY,w.w,clipTop-clipY);renderer.render(w.scene,w.camera);
  }
  if(copy){
   headerContext.clearRect(0,0,sw,sh);
   headerContext.drawImage(canvas,sx,0,sw,sh,0,0,sw,sh);
   physicalScissor(sx,sy,sw,sh);renderer.clear(true,true,false);
  }
  renderer.setScissorTest(false);
 }
 function snapshot(){
  const rows=worlds.map(w=>w.people.map(p=>({color:p.color,shirt:p.shirt,scale:p.scale,x:p.x/w.w,y:p.y/w.h,angle:p.angle,heading:p.heading,speed:p.speed,phase:p.phase,amount:p.amount,rest:p.rest,until:p.until})));
  saved=rows.map((r,i)=>[...r,...(saved[i]??[]).slice(r.length)]);
  return saved;
 }
 function dispose(){
  if(disposed)return;disposed=true;canvas.removeEventListener('webglcontextlost',lost);
  for(const w of worlds){w.talk.dispose();for(const p of w.people)p.dispose();w.contacts.dispose();w.sun.shadow.dispose();w.scene.clear();w.people.length=0}
  resources.dispose();floorGeometry.dispose();floorMaterial.dispose();renderer.dispose();renderer.forceContextLoss();canvas.remove();
  if(headerCanvas){headerCanvas.width=headerCanvas.height=1;headerCanvas.remove()}worlds=[];
 }
 return {resize,render,snapshot,syncHeader,dispose};
}
