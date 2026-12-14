/* Original little walkers: a local, decorative Canvas 2D scene. */
(()=>{
 'use strict';
 const sides=[...document.querySelectorAll('canvas[data-crowd-side]')],toggle=document.querySelector('[data-crowd-toggle]');
 if(sides.length!==2||!toggle)return;
 const eligible=matchMedia('(min-width:1360px) and (prefers-reduced-motion:no-preference)');
 const key='cb-crowd-paused',period=1000/24;
 const layer=sides[0].parentElement;
 const headerHost=document.querySelector('header .header-inner'),headerLayer=document.createElement('div');
 headerLayer.className='crowd-header-layer';headerLayer.setAttribute('aria-hidden','true');
 headerHost?.prepend(headerLayer);
 let paused=false,alive=true,frame=0,last=0,worlds=[],threeWorld=null,threeModule=null,loading=false,failed=false;
 try{paused=localStorage.getItem(key)==='1'}catch{}
 const stateKey='cb-crowd-state-v1',headerStateKey='cb-crowd-header-v1';
 function validWalker(p){
  if(!p||!Number.isInteger(p.color)||p.color<0||p.color>4||!(p.shirt===null||Number.isInteger(p.shirt)&&p.shirt>=0&&p.shirt<4))return null;
  // Migrate the four previous shirt colors to black without resetting walkers.
  const range={scale:[.85,1.2],x:[0,1],y:[0,1],speed:[10,24],phase:[0,1],amount:[0,1],rest:[0,3],until:[-3,10],angle:[-1e6,1e6],heading:[-1e6,1e6]},out={color:p.color,shirt:p.shirt===null?null:0};
  for(const [k,[lo,hi]] of Object.entries(range)){if(!Number.isFinite(p[k])||p[k]<lo||p[k]>hi)return null;out[k]=p[k]}
  for(const k of ['angle','heading'])if(Math.abs(out[k])>Math.PI*8)out[k]=Math.atan2(Math.sin(out[k]),Math.cos(out[k]));
  return out;
 }
 function readPair(key,limit){
  try{
   const raw=sessionStorage.getItem(key);if(!raw||raw.length>16000)return [[],[]];
   const v=JSON.parse(raw);
   if(!Array.isArray(v)||v.length!==2)return [[],[]];
   return v.map(a=>Array.isArray(a)&&a.length<=limit?a.map(validWalker).filter(Boolean):[]);
  }catch{return [[],[]]}
 }
 const readState=()=>[...readPair(stateKey,12),...readPair(headerStateKey,4)];
 let roster=readState();
 function remember(){
  if(threeWorld)roster=threeWorld.snapshot();
  else if(worlds.length){
   for(const w of worlds){
    const side=w.side;
    const active=w.people.map(p=>({color:p.color,shirt:p.shirt,scale:p.size/37,x:p.x/w.w,y:p.y/w.h,angle:p.angle,heading:p.angle,speed:p.speed,phase:p.phase/PHASES,amount:p.rest>0?0:1,rest:p.rest,until:p.until}));
    roster[side]=[...active,...(roster[side]??[]).slice(active.length)];
   }
  }
  if(roster.length>=2)try{sessionStorage.setItem(stateKey,JSON.stringify(roster.slice(0,2)));if(roster.length===4)sessionStorage.setItem(headerStateKey,JSON.stringify(roster.slice(2)))}catch{}
 }
 const random=(a,b)=>a+Math.random()*(b-a),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 // Only the unobstructed space on either side of the logo is a walking
 // area. Rectangles are relative to the document-scrolling header layer,
 // never the fixed viewport. Scrolling cannot change their local geometry.
 function headerRegions(){
  const header=document.querySelector('header'),brand=header?.querySelector('.brand'),account=header?.querySelector('.account'),nav=header?.querySelector('nav');
  if(!headerHost||!brand||!account||!nav)return [];
  const frame=header.getBoundingClientRect(),logo=brand.getBoundingClientRect(),controls=account.getBoundingClientRect(),menu=nav.getBoundingClientRect(),bounds=headerLayer.getBoundingClientRect();
  const y=Math.ceil(Math.max(frame.top,logo.top+4)-bounds.top),bottom=Math.floor(Math.min(logo.bottom-4,menu.top-8)-bounds.top);
  const h=Math.max(0,bottom-y);
  const region=(left,right)=>{const x=Math.ceil(left-bounds.left),w=Math.max(0,Math.floor(right-bounds.left)-x);return {x,y,w,h}};
  return [region(frame.left+8,logo.left-12),region(logo.right+12,Math.min(frame.right-8,controls.left-12))];
 }
 // Reserve headroom for a bubble without changing character scale.
 const headerFootMin=(h,scale)=>Math.min(h-14,48*scale+17);
 // Gentle ground-plane separation. Do not push a talking pair apart;
 // other walkers move around them. A fixed index tie-break resolves
 // exact overlaps without introducing random jitter.
 function separate(people,w,h,talking,dt,header=false){
  if(dt<=0)return;
  for(let i=0;i<people.length;i++)for(let j=i+1;j<people.length;j++){
   const a=people[i],b=people[j],fixedA=talking.has(a),fixedB=talking.has(b);
   if(fixedA&&fixedB)continue;
   const dx=b.x-a.x,dy=(b.y-a.y)/.72,dist2=dx*dx+dy*dy;
   const target=16*((a.scale??a.size/37)+(b.scale??b.size/37))/2;
   if(dist2>=target*target)continue;
   const dist=Math.sqrt(dist2),nx=dist>1e-5?dx/dist:Number(header),ny=dist>1e-5?dy/dist:Number(!header);
   const push=Math.min(target-dist,32*dt)/(fixedA||fixedB?1:2);
   for(const [p,sign,fixed] of [[a,-1,fixedA],[b,1,fixedB]]){
    if(fixed)continue;
    const margin=Math.min(p.scale===undefined?p.size*.55+5:26*p.scale+6,w/2,h/2);
    const scale=p.scale??p.size/37;
    const mx=header?Math.min(Math.max(44,margin),w/2):margin;
    p.x=clamp(p.x+sign*nx*push,mx,w-mx);p.y=clamp(p.y+sign*ny*push*.72,header?headerFootMin(h,scale):margin,header?h-14:h-margin);
   }
  }
 }
 // One small speech bubble per close group. Both renderers share the same
 // proximity, duration and cooldown rules; no separate timer or requests.
 function createTalk(side){
  const header=side>=2,limit=header?1:2;
  const area=document.createElement('div');area.className='crowd-talk-area';area.dataset.crowdTalkArea=['left','right','header-left','header-right'][side];area.setAttribute('aria-hidden','true');
  area.hidden=header;
  const bubbles=Array.from({length:limit},()=>{
   const b=document.createElement('div');b.className='crowd-talk';b.dataset.crowdTalk='';b.hidden=true;
   for(let i=0;i<3;i++)b.appendChild(document.createElement('span'));
   area.appendChild(b);return b;
  });
  (header?headerLayer:layer).appendChild(area);
  const cooldown=new WeakMap(),headings=new Map(),groups=[];
  let clock=0;
  const distance=(a,b)=>Math.hypot(a.x-b.x,(a.y-b.y)*1.25);
  const diameter=members=>Math.max(0,...members.flatMap((a,i)=>members.slice(i+1).map(b=>distance(a,b))));
  const duration=()=>random(5,20);
  const ready=p=>(cooldown.get(p)??0)<=clock;
  function release(p){cooldown.set(p,clock+8)}
  // A new participant must be near someone in the conversation without
  // overlapping anyone or stretching the group across the scene.
  function canJoin(g,p){
   if(g.members.length>=4||g.elapsed>=18||!ready(p))return false;
   const ds=g.members.map(m=>distance(m,p));
   return Math.min(...ds)>=12&&Math.min(...ds)<=30&&Math.max(...ds)<=66;
  }
  function extend(g){g.duration=Math.min(20,Math.max(g.duration,g.elapsed+g.members.length*1.2))}
  function position(r,visible){
   if(!header)return;
   area.hidden=!visible;
   const next=[r.x,r.y,r.w,r.h].join(',');
   if(area.dataset.bounds===next)return;
   area.dataset.bounds=next;
   area.style.left=r.x+'px';area.style.top=r.y+'px';area.style.width=r.w+'px';area.style.height=r.h+'px';
  }
  function step(people,dt){
   clock+=dt;headings.clear();
   for(let i=groups.length-1;i>=0;i--){
    const g=groups[i];g.elapsed+=dt;
    for(const p of g.members)if(!people.includes(p))release(p);
    g.members=g.members.filter(p=>people.includes(p));
    if(g.members.length<2||g.elapsed>=g.duration||diameter(g.members)>(g.members.length===2?43:76)){
     g.members.forEach(release);groups.splice(i,1);
    }
   }
   const busy=new Set(groups.flatMap(g=>g.members));
   if(dt>0){
    // Prefer joining a conversation over starting a competing pair.
    const joinNearby=()=>{
     for(const p of people){
      if(busy.has(p)||!ready(p))continue;
      const candidate=groups.filter(g=>canJoin(g,p)).sort((a,b)=>Math.min(...a.members.map(m=>distance(m,p)))-Math.min(...b.members.map(m=>distance(m,p))))[0];
      if(candidate){candidate.members.push(p);busy.add(p);extend(candidate)}
     }
    };
    if(groups.length)joinNearby();
    if(groups.length<limit){
     const candidates=[];
     for(let i=0;i<people.length;i++)for(let j=i+1;j<people.length;j++){
      const a=people[i],b=people[j];if(busy.has(a)||busy.has(b)||!ready(a)||!ready(b))continue;
      const d=distance(a,b);if(d>=12&&d<=30)candidates.push({a,b,d});
     }
     candidates.sort((a,b)=>a.d-b.d);
     for(const {a,b} of candidates){
      if(groups.length>=limit)break;
      if(busy.has(a)||busy.has(b))continue;
      groups.push({members:[a,b],elapsed:0,duration:duration()});busy.add(a);busy.add(b);
      joinNearby();
     }
    }
    // If two groups approach during resize or layout changes, merge only
    // when all members fit within a single four-person conversation.
    if(groups.length===2){
     const [a,b]=groups,combined=[...a.members,...b.members];
     const gap=Math.min(...a.members.flatMap(p=>b.members.map(q=>distance(p,q))));
     if(combined.length<=4&&gap>=12&&gap<=30&&diameter(combined)<=66&&Math.max(a.elapsed,b.elapsed)<18){
      a.duration=Math.min(20,Math.max(a.duration,b.duration));a.elapsed=Math.max(a.elapsed,b.elapsed);a.members=combined;extend(a);groups.pop();
     }
    }
   }
   for(const g of groups){
    const x=g.members.reduce((sum,p)=>sum+p.x,0)/g.members.length,y=g.members.reduce((sum,p)=>sum+p.y,0)/g.members.length;
    const speaker=g.members[Math.floor(g.elapsed/1.2)%g.members.length];
    for(const p of g.members){
     // Everyone faces the current speaker; the speaker faces the group.
     const target=p===speaker?{x,y}:speaker;
     let dx=target.x-p.x,dy=(target.y-p.y)/.72;
     if(Math.hypot(dx,dy)<.001){const other=g.members.find(m=>m!==p);dx=other.x-p.x;dy=(other.y-p.y)/.72}
     headings.set(p,Math.atan2(dy,dx));
    }
   }
   return headings;
  }
  function draw(w,h){
   for(let i=0;i<bubbles.length;i++){
    const bubble=bubbles[i],g=groups[i];if(bubble.hidden===!!g)bubble.hidden=!g;
    if(!g)continue;
    const index=Math.floor(g.elapsed/1.2)%g.members.length,speaker=g.members[index];
    const scale=speaker.scale??speaker.size/37;
    const dots=String(1+Math.floor((g.elapsed%1.2)/.4)),who=String.fromCharCode(97+index),size=String(g.members.length);
    if(bubble.dataset.dots!==dots)bubble.dataset.dots=dots;
    if(bubble.dataset.speaker!==who)bubble.dataset.speaker=who;
    if(bubble.dataset.members!==size)bubble.dataset.members=size;
    const x=clamp(speaker.x-13,2,Math.max(2,w-28)),y=clamp(speaker.y-48*scale-14,3,Math.max(3,h-22));
    const transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px)';
    if(bubble.style.transform!==transform)bubble.style.transform=transform;
   }
  }
  return {step,draw,position,dispose(){area.remove();groups.length=0;headings.clear()}};
 }
 const colors=[
  {face:'#f4f2e9',body:'#f7f5ed',shade:'#d9d8ce'},
  {face:'#f4f2e9',body:'#f7f5ed',shade:'#d9d8ce',hat:'#191919'},
  {face:'#f5d78a',body:'#f7d88c',shade:'#d8b86a'},
  {face:'#a3bec9',body:'#a9c4ce',shade:'#829fac'},
  {face:'#cf7869',body:'#d18070',shade:'#a95d52'},
  {face:'#f4f2e9',body:'#f7f5ed',shade:'#d9d8ce',shirt:'#171717'},
  {face:'#f4f2e9',body:'#f7f5ed',shade:'#d9d8ce',shirt:'#171717',hat:'#191919'}
 ];
 const sprites=new Map(),PHASES=8;
 let shadowSprite;
 function longShadow(){
  if(shadowSprite)return shadowSprite;
  const c=document.createElement('canvas');c.width=144;c.height=36;
  const g=c.getContext('2d');
  g.translate(72,18);g.scale(72,18);
  const fade=g.createRadialGradient(0,0,.12,0,0,1);
  fade.addColorStop(0,'rgba(85,85,85,.14)');
  fade.addColorStop(.66,'rgba(85,85,85,.12)');
  fade.addColorStop(1,'rgba(85,85,85,0)');
  g.fillStyle=fade;g.beginPath();g.arc(0,0,1,0,Math.PI*2);g.fill();
  return shadowSprite=c;
 }
 // Eight directions are derived from an original rounded figure, not a
 // downloaded 3D model or sprite. Render its walking poses only once.
 function sprite(palette,direction,phase){
  const id=palette+':'+direction+':'+phase;
  if(sprites.has(id))return sprites.get(id);
  const canvas=document.createElement('canvas');canvas.width=96;canvas.height=112;
  const g=canvas.getContext('2d');g.scale(2,2);g.lineJoin='round';g.lineCap='round';
  const c=colors[palette],angle=direction*Math.PI/4,side=Math.cos(angle),front=Math.sin(angle);
  const swing=phase===PHASES?0:Math.sin(phase*Math.PI*2/PHASES),lift=phase===PHASES?0:Math.abs(swing)*.65;
  const ink='#343634';
  const shape=(fill,path,width=.83)=>{g.beginPath();path();g.fillStyle=fill;g.fill();if(width){g.lineWidth=width;g.strokeStyle=ink;g.stroke()}};
  const oval=(x,y,rx,ry,fill,width=.83)=>shape(fill,()=>g.ellipse(x,y,rx,ry,0,0,Math.PI*2),width);
  const headX=24+side*2,headY=14-lift;
  const shoulder=24-side*.65,hipY=36-lift,bodyW=6.5+2*Math.abs(front);
  const stepX=swing*side*4.8,stepY=swing*(front*2.8-.5);
  // Contact shadow only. Long shadows are drawn separately to avoid clipping
  // to the small cached character sprites.
  g.fillStyle='rgba(85,85,85,.08)';g.beginPath();g.ellipse(24,47,8.0,2.2,0,0,Math.PI*2);g.fill();
  const limb=(x,y,ex,ey,r,fill)=>shape(fill,()=>{
   const dx=ex-x,dy=ey-y,n=Math.hypot(dx,dy)||1,nx=-dy/n*r,ny=dx/n*r;
   g.moveTo(x+nx,y+ny);g.quadraticCurveTo((x+ex)/2+nx,(y+ey)/2+ny,ex+nx,ey+ny);
   g.quadraticCurveTo(ex+dx/n*r,ey+dy/n*r,ex-nx,ey-ny);
   g.quadraticCurveTo((x+ex)/2-nx,(y+ey)/2-ny,x-nx,y-ny);g.quadraticCurveTo(x-dx/n*r,y-dy/n*r,x+nx,y+ny);g.closePath();
  });
  const legGap=3.2+Math.abs(front)*1.6,armGap=bodyW-.8;
  // Far limbs first, with opposite swings and subtle occlusion.
  limb(24+legGap,hipY,24+legGap-stepX,44-stepY,3.0,c.shade);
  limb(shoulder+armGap,25-lift,shoulder+armGap+side*1.4+stepX*.45,35+stepY*.45-lift,2.35,c.shade);
  if(c.shirt)limb(shoulder+armGap,25-lift,shoulder+armGap+(side*1.4+stepX*.45)*.48,30+stepY*.22-lift,2.55,c.shirt);
  limb(24-legGap,hipY,24-legGap+stepX,44+stepY,3.15,c.body);
  shape(c.body,()=>{
   g.moveTo(shoulder-3.8,20-lift);g.bezierCurveTo(shoulder-bodyW-1,22-lift,shoulder-bodyW-1,30-lift,24-bodyW,36-lift);
   g.bezierCurveTo(24-bodyW+1,41-lift,24+bodyW-1,41-lift,24+bodyW,36-lift);
   g.bezierCurveTo(shoulder+bodyW+1,31-lift,shoulder+bodyW+1,23-lift,shoulder+4.1,20-lift);g.closePath();
  });
  // Fine shading rather than clothing detail.
  shape(c.shade,()=>{g.moveTo(shoulder+bodyW-2,24-lift);g.quadraticCurveTo(shoulder+bodyW+1,30-lift,24+bodyW-.65,36-lift);g.quadraticCurveTo(24+bodyW-3.6,39-lift,24+bodyW-4.5,37-lift);g.quadraticCurveTo(shoulder+bodyW-.8,31-lift,shoulder+bodyW-2,24-lift);g.closePath()},0);
  if(c.shirt)shape(c.shirt,()=>{
   g.moveTo(shoulder-4,20-lift);g.quadraticCurveTo(shoulder,24-lift,shoulder+4,20-lift);
   g.quadraticCurveTo(shoulder+bodyW+1,22-lift,24+bodyW+.5,33-lift);
   g.quadraticCurveTo(24,35-lift,24-bodyW-.5,33-lift);
   g.quadraticCurveTo(shoulder-bodyW-1,22-lift,shoulder-4,20-lift);g.closePath();
  },.65);
  limb(shoulder-armGap,25-lift,shoulder-armGap+side*1.4-stepX*.5,35-stepY*.5-lift,2.65,c.body);
  if(c.shirt)limb(shoulder-armGap,25-lift,shoulder-armGap+(side*1.4-stepX*.5)*.48,30-stepY*.25-lift,2.9,c.shirt);
  oval(headX,headY,8.7,9.15,c.face,1);
  if(c.hat){
   shape(c.hat,()=>{g.moveTo(headX-7.4,headY-5.5);g.bezierCurveTo(headX-8.5,headY-14.1,headX+8.5,headY-14.1,headX+7.4,headY-5.5);g.quadraticCurveTo(headX,headY-3.9,headX-7.4,headY-5.5);g.closePath()},.65);
   oval(headX+side*5.0,headY-5.1+front*.85,5.4+Math.abs(front)*2,1.55,c.hat,.65);
  }
  if(front>-.38){
   const eyeX=headX+side*4.3,eyeY=headY+.6+Math.max(0,front)*1.4;
   if(Math.abs(side)<.8)oval(eyeX-2.1,eyeY,.75,.9,ink,0);
   oval(eyeX+1.2,eyeY,.75,.9,ink,0);
  }
  sprites.set(id,canvas);return canvas;
 }
 function makePerson(w,h,index,count,side){
  const prior=roster[side]?.[index],size=prior?prior.scale*37:random(33,42),margin=Math.min(side>=2?44:size*.55+5,w/2,h/2);
  const y=clamp(prior?prior.y*h:(index+.5)*h/count+random(-28,28),side>=2?headerFootMin(h,size/37):margin,side>=2?h-14:h-margin);
  const roll=Math.random(),shirt=prior?prior.shirt:index%2===0?0:null,color=prior?.color??(index===1?1:shirt!==null?roll<.25?1:0:roll<.68?0:roll<.81?1:roll<.89?2:roll<.96?3:4);
  return {x:clamp(prior?prior.x*w:random(margin,Math.max(margin,w-margin)),margin,w-margin),y,size,palette:shirt!==null?5+Number(color===1):color,color,shirt,angle:prior?.heading??(side>=2?(index%2?Math.PI:0)+random(-.3,.3):random(0,Math.PI*2)),speed:prior?.speed??random(10,21),phase:prior?prior.phase*PHASES:random(0,8),until:prior?.until??random(2,7),rest:prior?.rest??0};
 }
 function createWorld(canvas,side){
  const {width:w,height:h}=canvas.getBoundingClientRect();
  if(side>=2?(w<100||h<88):(w<65||h<180))return null;
  const scale=Math.min(devicePixelRatio||1,1.5,Math.sqrt(950000/(w*h)));
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  const g=canvas.getContext('2d',{alpha:true});if(!g)return null;
  g.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
  const count=side>=2?(w>=300?4:w>=210?3:w>=128?2:1):clamp(Math.round(w*h/30000),2,12);
  return {canvas,g,w,h,side,visible:true,talk:createTalk(side),people:Array.from({length:count},(_,i)=>makePerson(w,h,i,count,side))};
 }
 function positionHeader(canvas,r){
  canvas.style.left=r.x+'px';canvas.style.top=r.y+'px';canvas.style.width=r.w+'px';canvas.style.height=r.h+'px';
 }
 function makeHeaderWorlds(){
  return headerRegions().flatMap((r,i)=>{
   if(r.w<100||r.h<88)return [];
   const canvas=document.createElement('canvas');canvas.dataset.crowdHeader=String(i);canvas.setAttribute('aria-hidden','true');
   positionHeader(canvas,r);headerLayer.appendChild(canvas);
   const world=createWorld(canvas,i+2);if(!world){canvas.remove();return []}
   const rect=canvas.getBoundingClientRect();world.visible=rect.bottom>0&&rect.top<innerHeight;
   world.region=r;world.talk.position(r,world.visible&&world.people.length>1);return [world];
  });
 }
 function sync2dHeader(){
  for(const w of worlds){
   if(w.side<2)continue;
   const rect=w.canvas.getBoundingClientRect(),wasVisible=w.visible;
   w.visible=rect.bottom>0&&rect.top<innerHeight;
   if(w.visible!==wasVisible)w.talk.position(w.region,w.visible&&w.people.length>1);
   if(w.visible&&!wasVisible)advance(w,0);
  }
 }
 function advance(world,dt){
  if(!world.visible)return;
  const {people,w,h,g}=world;
  const talking=world.talk.step(people,dt);
  for(const p of people){
   if(talking.has(p))continue;
   if(p.rest>0){p.rest=Math.max(0,p.rest-dt);continue}
   p.until-=dt;
   if(p.until<=0){p.until=random(3.5,9);p.angle+=random(-1.15,1.15);if(Math.random()<.23){p.rest=random(.8,2.8);continue}}
   const margin=Math.min(world.side>=2?44:p.size*.55+5,w/2,h/2),dx=Math.cos(p.angle)*p.speed*dt,dy=Math.sin(p.angle)*p.speed*dt*.75;
   const nx=p.x+dx,ny=p.y+dy;
   if(nx<margin||nx>w-margin)p.angle=Math.PI-p.angle;
   const minY=world.side>=2?headerFootMin(h,p.size/37):margin,maxY=world.side>=2?h-14:h-margin;
   if(ny<minY||ny>maxY)p.angle=-p.angle;
   p.x=clamp(nx,margin,w-margin);p.y=clamp(ny,minY,maxY);
   p.phase=(p.phase+dt*(4.2+p.speed*.13))%PHASES;
  }
  separate(people,w,h,talking,dt,world.side>=2);
  g.clearRect(0,0,w,h);
  // The long shadows all point in the same world-space light direction.
  for(const p of people){
   g.save();g.translate(p.x,p.y);g.rotate(.178);
   g.drawImage(longShadow(),-p.size*.12,-p.size*.12,p.size*.84,p.size*.24);
   g.restore();
  }
  // Nearer walkers overlap farther ones naturally.
  for(const p of [...people].sort((a,b)=>a.y-b.y)){
   const dir=(Math.round((talking.get(p)??p.angle)/(Math.PI/4))%8+8)%8,pose=p.rest>0||talking.has(p)?PHASES:Math.floor(p.phase);
   const img=sprite(p.palette,dir,pose);
   g.drawImage(img,p.x-p.size*24/56,p.y-p.size*47/56,p.size*48/56,p.size);
  }
  world.talk.draw(w,h);
 }
 const running=()=>alive&&eligible.matches&&!paused&&!document.hidden&&(threeWorld!==null||worlds.length>0);
 function stop(){if(frame)cancelAnimationFrame(frame);frame=0;last=0}
 function tick(t){
  frame=0;if(!eligible.matches){refresh();return}if(!running())return;
  if(!last||t-last>=period){const dt=last?Math.min((t-last)/1000,.1):0;last=t;if(threeWorld){try{threeWorld.render(dt)}catch{fallback();return}}else for(const w of worlds)advance(w,dt)}
  frame=requestAnimationFrame(tick);
 }
 function start(){if(!frame&&running())frame=requestAnimationFrame(tick)}
 function release3d(){const previous=threeWorld;threeWorld=null;previous?.dispose();delete layer.dataset.crowdRenderer}
 function clear2d(){for(const w of worlds){w.talk.dispose();if(w.side>=2){w.canvas.width=1;w.canvas.height=1;w.canvas.remove()}}worlds=[];sprites.clear();for(const c of sides){c.width=1;c.height=1}}
 function fallback(){remember();failed=true;release3d();refresh()}
 function load3d(){
  if(loading)return;loading=true;
  const modulePath='/crowd-3d.js?v=9';
  // An older controller can still use the stable alias if its hashed
  // module disappeared during a deployment.
  import(modulePath).catch(error=>modulePath.startsWith('/cb-static/')?import('/crowd-3d.js?v=9'):Promise.reject(error)).then(module=>{threeModule=module}).catch(()=>{failed=true}).finally(()=>{loading=false;if(alive)refresh()});
 }
 function refresh(){
  stop();toggle.hidden=!eligible.matches;
  toggle.setAttribute('aria-pressed',String(paused));toggle.textContent=paused?'배경 움직임 켜기':'배경 움직임 끄기';
  if(!eligible.matches||!alive){remember();release3d();clear2d();return}
  if(document.hidden)return;
  if(!failed){
   if(!threeModule){load3d();return}
   try{
    if(!threeWorld){threeWorld=threeModule.createCrowd3d(layer,fallback,roster,createTalk,separate,headerRegions,headerLayer);clear2d();layer.dataset.crowdRenderer='three'}
    threeWorld.resize();start();return;
   }catch{failed=true;release3d()}
  }
  layer.dataset.crowdRenderer='2d';
  remember();clear2d();worlds=[...sides.map(createWorld).filter(Boolean),...makeHeaderWorlds()];
  for(const w of worlds)advance(w,0);
  start();
 }
 toggle.addEventListener('click',()=>{
  paused=!paused;try{localStorage.setItem(key,paused?'1':'0')}catch{}
  toggle.setAttribute('aria-pressed',String(paused));toggle.textContent=paused?'배경 움직임 켜기':'배경 움직임 끄기';
  if(paused){stop();remember()}else start();
 });
 let resize=0,scrollFrame=0;
 const scheduleResize=()=>{if(!alive||(!eligible.matches&&!threeWorld&&!worlds.length))return;if(resize)cancelAnimationFrame(resize);resize=requestAnimationFrame(()=>{resize=0;refresh()})};
 addEventListener('resize',scheduleResize);
 addEventListener('scroll',()=>{
  if(!alive||!eligible.matches||document.hidden||scrollFrame)return;
  scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;if(threeWorld){try{if(threeWorld.syncHeader?.()&&!frame)threeWorld.render(0)}catch{fallback()}}else sync2dHeader()});
 },{passive:true});
 // Fonts, responsive layout and account text may alter the free rectangles.
 if(typeof ResizeObserver!=='undefined'){
  const observer=new ResizeObserver(scheduleResize);
  for(const el of document.querySelectorAll('header .brand,header .account,header nav'))observer.observe(el);
 }
 eligible.addEventListener('change',refresh);
 // A hidden tab may have been resized without delivering its animation
 // callback. Recalculate the current gutters before resuming rendering.
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){stop();remember();return}
  if(!eligible.matches||!alive||!threeWorld&&!worlds.length){refresh();return}
  if(threeWorld){try{threeWorld.resize();start()}catch{fallback()}return}
  sync2dHeader();
  if(worlds.some(w=>{const r=w.canvas.getBoundingClientRect();return r.width!==w.w||r.height!==w.h})){refresh();return}
  start();
 });
 addEventListener('pagehide',()=>{remember();alive=false;stop();if(resize)cancelAnimationFrame(resize);if(scrollFrame)cancelAnimationFrame(scrollFrame);resize=scrollFrame=0;release3d();clear2d()});
 addEventListener('pageshow',event=>{if(event.persisted){roster=readState();try{paused=localStorage.getItem(key)==='1'}catch{}alive=true;refresh()}});
 refresh();
})();
