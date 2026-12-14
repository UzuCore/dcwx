// Single-scene extraction of the selected V4 Three.js study, scene 04.
// Shared lazy Three.js module. Render only the brain into a small transparent
// canvas; the DCWX wordmark stays in its original SVG.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
const TAU=2*Math.PI,sin=Math.sin,cos=Math.cos,clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export const RELAY_PERIOD_MS=3800;
export const RELAY_VIEWBOX={x:14,y:8,width:193,height:179};
export async function createRelayScene(svgText,scale=2){
 const xml=new XMLSerializer(),svg=new DOMParser().parseFromString(svgText,'image/svg+xml').documentElement;
 const nodes=[...svg.children].filter(n=>n.localName!=='title');
 if(svg.getAttribute('viewBox')!=='14 8 544 179'||nodes.length!==5)throw Error('Unexpected original SVG structure');
 const circuitArtwork=nodes.slice(1,3).map(n=>n.cloneNode(true));for(const n of circuitArtwork)n.querySelectorAll('rect').forEach(r=>r.remove());
const XY=(x,y)=>[x-109,110-y],V=(x,y,z=0)=>new THREE.Vector3(...XY(x,y),z);
const ink='#191815',cream='#fffaf2',gold='#ffda49';
const inkMat=new THREE.MeshBasicMaterial({color:ink,toneMapped:false});
const outlineMat=new THREE.MeshBasicMaterial({color:ink,side:THREE.BackSide,toneMapped:false});
// Controlled illustrative shading: retain the source palette instead of
// introducing dark photographic shadows or a flesh-like surface.
function illustratedMaterial(color,amount){
 return new THREE.ShaderMaterial({
  uniforms:{baseColor:{value:new THREE.Color(color)},shade:{value:amount}},
  vertexShader:'varying vec3 nView;void main(){nView=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform vec3 baseColor;uniform float shade;varying vec3 nView;void main(){vec3 n=normalize(nView);float k=smoothstep(-.5,.95,dot(n,normalize(vec3(-.45,.65,1.))));vec3 tint=mix(vec3(1.,.97,.92),vec3(1.),k);gl_FragColor=vec4(baseColor*(1.-shade*(1.-k))*tint,1.); \n#include <colorspace_fragment>\n}',
  toneMapped:false
 });
}
const goldMat=illustratedMaterial(gold,.28);
const shellMat=illustratedMaterial(cream,.48);
const lightMat=new THREE.MeshBasicMaterial({color:'#ffe367',toneMapped:false}),warmMat=new THREE.MeshBasicMaterial({color:'#ffb52e',toneMapped:false});

function shape(start,curves){
 const s=new THREE.Shape();s.moveTo(...XY(...start));
 for(const c of curves){if(c.length===2)s.lineTo(...XY(...c));else s.bezierCurveTo(...XY(c[0],c[1]),...XY(c[2],c[3]),...XY(c[4],c[5]))}
 s.closePath();return s;
}
const leftShape=shape([109,48],[[94,31,70,35,56,52],[41,53,29,66,29,82],[17,92,14,111,24,127],[19,143,30,160,48,163],[60,185,91,188,109,170],[109,48]]);
const rightShape=shape([109,48],[[109,170],[124,188,157,185,171,164],[190,158,201,141,194,126],[204,111,198,92,187,82],[187,66,175,53,162,52],[149,34,124,33,109,48]]);
// Inflate the original left/right Bezier outlines, rather than extrude a flat badge.
const profiles=[leftShape,rightShape].map((shape,i)=>({center:new THREE.Vector2(i?42:-42,0),outline:shape.getPoints(36),side:i}));
function radiusAt(profile,a){
 const dx=cos(a),dy=sin(a),o=profile.center,p=profile.outline;let best=Infinity;
 for(let k=0;k<p.length;k++){
  const u=p[k],v=p[(k+1)%p.length],ex=v.x-u.x,ey=v.y-u.y,rx=u.x-o.x,ry=u.y-o.y,den=dx*ey-dy*ex;
  if(Math.abs(den)<1e-9)continue;
  const t=(rx*ey-ry*ex)/den,f=(rx*dy-ry*dx)/den;
  if(t>0&&f>=-1e-6&&f<=1+1e-6&&t<best)best=t;
 }
 if(!Number.isFinite(best))throw Error('Original brain outline is not radially closed');
 return best;
}
function sculptDepth(a,r,y,front){
 // Broad, gentle lobes, no anatomical or photographic texture.
 return (front?46:39)*(1+r*(.055*cos(3*a+.5)+.07*cos((y+5)*.085)));
}
function surfaceZ(side,x,y){
 const profile=profiles[side],dx=x-profile.center.x,dy=y-profile.center.y,a=Math.atan2(dy,dx),r=clamp(Math.hypot(dx,dy)/radiusAt(profile,a),0,.999999);
 return Math.sqrt(Math.max(0,1-r*r))*sculptDepth(a,r,y,true);
}
function volumeGeometry(side,frontOnly=false){
 const profile=profiles[side],o=profile.center,segments=100,half=28,steps=frontOnly?half:2*half,positions=[],uv=[],ix=[],radii=Array.from({length:segments},(_,k)=>radiusAt(profile,k*TAU/segments)),fx=side?109:14,fw=side?98:95;
 function vert(x,y,z){positions.push(x,y,z+(frontOnly?.65:0));uv.push((x+109-fx)/fw,(77+y)/179)}
 vert(o.x,o.y,46);
 for(let j=1;j<=steps;j++){
  if(j===2*half)break;
  const theta=Math.PI*j/(2*half),r=sin(theta),c=cos(theta);
  for(let k=0;k<segments;k++){
   const a=k*TAU/segments,x=o.x+r*radii[k]*cos(a),y=o.y+r*radii[k]*sin(a);
   vert(x,y,c*sculptDepth(a,r,y,c>=0));
  }
 }
 const ring=(j,k)=>1+(j-1)*segments+((k+segments)%segments);
 for(let k=0;k<segments;k++)ix.push(0,ring(1,k),ring(1,k+1));
 const last=frontOnly?half:2*half-1;
 for(let j=1;j<last;j++)for(let k=0;k<segments;k++){
  const a=ring(j,k),b=ring(j+1,k),c=ring(j+1,k+1),d=ring(j,k+1);ix.push(a,b,c,a,c,d);
 }
 if(!frontOnly){
  const pole=positions.length/3;vert(o.x,o.y,-39);
  for(let k=0;k<segments;k++)ix.push(ring(last,k),pole,ring(last,k+1));
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);g.computeVertexNormals();g.computeBoundingBox();return g;
}
function inkHull(g){
 const hull=g.clone(),pos=hull.attributes.position,n=hull.attributes.normal;
 for(let i=0;i<pos.count;i++)pos.setXYZ(i,pos.getX(i)+2.15*n.getX(i),pos.getY(i)+2.15*n.getY(i),pos.getZ(i)+2.15*n.getZ(i));
 pos.needsUpdate=true;hull.computeBoundingBox();return hull;
}
function roundRect(w,h,r){
 const s=new THREE.Shape(),x=-w/2,y=-h/2;
 s.moveTo(x+r,y);s.lineTo(x+w-r,y);s.quadraticCurveTo(x+w,y,x+w,y+r);s.lineTo(x+w,y+h-r);s.quadraticCurveTo(x+w,y+h,x+w-r,y+h);s.lineTo(x+r,y+h);s.quadraticCurveTo(x,y+h,x,y+h-r);s.lineTo(x,y+r);s.quadraticCurveTo(x,y,x+r,y);return s;
}
function extruded(s,depth,bevel){
 return new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3,curveSegments:15,steps:1});
}
function mesh(geo,material,parent){const m=new THREE.Mesh(geo,material);if(parent)parent.add(m);return m}
function texture(parts,x,y,w,h){
 const source='<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+[x,y,w,h].join(' ')+'" width="'+w*4+'" height="'+h*4+'">'+parts.map(n=>xml.serializeToString(n)).join('')+'</svg>';
 return new Promise((ok,no)=>{const img=new Image();img.onload=()=>{const c=document.createElement('canvas');c.width=w*4;c.height=h*4;c.getContext('2d').drawImage(img,0,0,c.width,c.height);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearMipmapLinearFilter;ok(t)};img.onerror=()=>no(Error('Logo texture decoding failed'));img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source)});
}

const grayPaths=[[[65,45],[73,53],[73,63],[83,72],[83,91]],[[92,56],[98,56]],[[129,56],[168,56]],[[139,73],[150,73],[160,63],[177,63]],[[167,93],[184,93]],[[52,128],[76,128],[76,120]],[[68,139],[82,139],[82,163]],[[128,128],[128,154],[139,165]],[[163,132],[179,132]]];
const blackPaths=[[[86,73],[86,95]],[[62,80],[78,98]],[[46,110],[68,110]],[[86,126],[86,141],[58,141],[54,137],[62,129]],[[58,151],[80,151],[88,160]],[[103,111],[109,111]],[[109,111],[115,111]],[[134,73],[134,95]],[[158,80],[141,98]],[[173,110],[150,110]],[[143,123],[162,137]],[[142,151],[167,151]]];

function rod(a,b,r){
 const vec=b.clone().sub(a),g=new THREE.CylinderGeometry(r,r,vec.length(),8,1,false);
 const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),vec.normalize());
 g.applyQuaternion(q);g.translate(...a.clone().add(b).multiplyScalar(.5).toArray());return g;
}
function sphereGeo(p,r){const g=new THREE.SphereGeometry(r,9,6);g.translate(...p.toArray());return g}

function joined(geos,material,parent){
 if(!geos.length)return null;const g=mergeGeometries(geos,false);for(const x of geos)x.dispose();if(!g)throw Error('3D geometry merge failed');return mesh(g,material,parent);
}

// Curved core faces follow the actual brain surface; the original chip dimensions and colors stay intact.
function curvedChip(side,w,h,r,depth,bevel,cx,cy,baseZ,offset){
 const g=extruded(roundRect(w,h,r),depth,bevel),pos=g.attributes.position;
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i);
  pos.setZ(i,pos.getZ(i)+offset+surfaceZ(side,cx+x,cy+y)-baseZ);
 }
 pos.needsUpdate=true;g.computeVertexNormals();g.computeBoundingBox();return g;
}
function makeHalf(i,tex){
 const group=new THREE.Group();brain.add(group);
 const shell=new THREE.Group();group.add(shell);
 const geo=volumeGeometry(i),body=mesh(geo,shellMat,shell);body.name='rounded-original-hemisphere-'+i;
 mesh(inkHull(geo),outlineMat,shell);
 // Exact original circuit SVG, UV-mapped onto the curved surface, not a flat decal.
 const circuit=new THREE.Group();group.add(circuit);
 const circuitMesh=mesh(volumeGeometry(i,true),new THREE.MeshBasicMaterial({map:tex,transparent:true,alphaTest:.025,depthWrite:false,toneMapped:false}),circuit);circuitMesh.renderOrder=2;
 const core=new THREE.Group();group.add(core);
 const [cx,cy]=XY(i?133:86,111),baseZ=surfaceZ(i,cx,cy);
 const coreBase=new THREE.Vector3(cx,cy,baseZ);core.position.copy(coreBase);
 mesh(curvedChip(i,38.4,34.4,9.2,3.5,.65,cx,cy,baseZ,-.5),inkMat,core);
 const chip=mesh(curvedChip(i,31.8,27.8,6.2,1.1,.25,cx,cy,baseZ,3.5),goldMat,core);
 return {group,shell,body,circuit,core,coreBase,chip};
}
function ray(a,b){
 const group=new THREE.Group(),pa=V(...a),pb=V(...b),center=pa.clone().add(pb).multiplyScalar(.5);group.position.copy(center);group.position.z=7;
 const a0=pa.sub(center),b0=pb.sub(center);
 joined([rod(a0,b0,2.4),sphereGeo(a0,2.4),sphereGeo(b0,2.4)],inkMat,group);brain.add(group);return {group,base:group.position.clone()};
}
function tracePoint(x,y,z=2.5){
 const side=x<109?0:1,[px,py]=XY(x,y);return new THREE.Vector3(px,py,surfaceZ(side,px,py)+z);
}
const relayTracks=[...blackPaths.filter(p=>p.length===2&&p.every(([x])=>(x<109)===(p[0][0]<109))),grayPaths[0],grayPaths[3]].slice(0,11).map(path=>{
 const pts=[];
 for(let j=1;j<path.length;j++)for(let k=0;k<8;k++){
  const t=k/8,[x0,y0]=path[j-1],[x1,y1]=path[j];pts.push(tracePoint(x0+(x1-x0)*t,y0+(y1-y0)*t));
 }
 pts.push(tracePoint(...path.at(-1)));return new THREE.CatmullRomCurve3(pts);
});
const jump=new THREE.QuadraticBezierCurve3(tracePoint(86,111,7),V(109,80,86),tracePoint(133,111,7));


 const [l,r]=await Promise.all([texture(circuitArtwork,14,8,95,179),texture(circuitArtwork,109,8,98,179)]);
 const renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'low-power'});
 renderer.setClearColor(0,0);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;renderer.setPixelRatio(1);
 renderer.setSize(RELAY_VIEWBOX.width*scale,RELAY_VIEWBOX.height*scale,false);
 const scene=new THREE.Scene();
 // Keep the original logo's exact viewBox and center. Only the first
 // 193 source units are rendered; the yellow wordmark begins at x=207.
 const camera=new THREE.OrthographicCamera(-95,98,102,-77,.1,1000);camera.position.set(0,0,500);
 const brain=new THREE.Group();scene.add(brain);
 const halves=[makeHalf(0,l),makeHalf(1,r)];
 ray([101,29],[94,21]);ray([116,26],[116,13]);ray([131,29],[138,21]);
 const relay=[...relayTracks,jump].map((_,i)=>mesh(new THREE.SphereGeometry(i===relayTracks.length?3.7:2.65,12,8),i%3===0?warmMat:lightMat,brain));
 let disposed=false;
 function resize(cssWidth,pixelRatio){
  const width=Math.max(1,Math.min(386,Math.round(cssWidth*Math.min(2,Math.max(1,pixelRatio||1)))));
  const height=Math.max(1,Math.round(width*RELAY_VIEWBOX.height/RELAY_VIEWBOX.width));
  const canvas=renderer.domElement;
  if(canvas.width===width&&canvas.height===height)return false;
  renderer.setSize(width,height,false);return true;
 }
 function draw(phase){
  if(disposed||renderer.getContext().isContextLost())throw Error('Logo graphics context lost');
  const p=((phase%1)+1)%1,a=TAU*p,b=sin(a);
  // The original V4 neural relay motion, unchanged.
  brain.rotation.set(.12*b,.18*sin(a+.5),0);
  for(let j=0;j<relay.length;j++){
   const q=(p*2+j*.123)%1,curve=j===relayTracks.length?jump:relayTracks[j],m=relay[j];
   curve.getPoint(q,m.position);m.scale.setScalar(.25+.85*sin(Math.PI*q));if(j===relayTracks.length)m.scale.multiplyScalar(1.15);
  }
  renderer.render(scene,camera);
  return renderer.domElement;
 }
 function dispose(){
  if(disposed)return;disposed=true;
  const geometries=new Set(),materials=new Set();
  scene.traverse(n=>{if(n.geometry)geometries.add(n.geometry);if(n.material)materials.add(n.material)});
  for(const g of geometries)g.dispose();
  for(const m of materials)m.dispose();
  l.dispose();r.dispose();renderer.dispose();renderer.forceContextLoss();
 }
 return {canvas:renderer.domElement,draw,resize,dispose,periodMs:RELAY_PERIOD_MS,revision:THREE.REVISION,depths:halves.map(h=>{const b=h.body.geometry.boundingBox;return b.max.z-b.min.z})};
}
