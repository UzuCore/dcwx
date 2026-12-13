import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Exercise the exact classic-script conversation controller without waiting
// a minute or adding a production test API or another asset dependency.
const source=readFileSync(new URL('../public/crowd.js',import.meta.url),'utf8');
const start=source.indexOf(' function createTalk(side){'),end=source.indexOf('\n const colors=[',start);
assert.ok(start>=0&&end>start);
function fixture(side,roll,fraction){
 const createElement=()=>({dataset:{},style:{},children:[],hidden:false,appendChild(x){this.children.push(x);return x},setAttribute(){},remove(){this.removed=true}});
 const layer=createElement(),math=Object.create(Math);
 let draws=0;math.random=()=>draws++%2===0?roll:fraction;
 const createTalk=runInNewContext(source.slice(start,end)+'\ncreateTalk',{document:{createElement},layer,Math:math,random:(a,b)=>a+math.random()*(b-a),clamp:(v,a,b)=>Math.max(a,Math.min(b,v))});
 const talk=createTalk(side),area=layer.children[0],people=[{x:60,y:85,scale:1},{x:84,y:85,scale:1}];
 return {talk,area,people,bubble:area.children[0]};
}
for(const [label,roll,fraction,duration] of [['brief',.1,.5,5.5],['normal',.6,.5,14],['long',.85,.5,30],['extended',.99,.5,50],['near one minute',.99,.99999,59.9998]]){
 test('conversation duration: '+label,()=>{
  const {talk,people,bubble}=fixture(2,roll,fraction);
  assert.equal(talk.step(people,.05).size,2);
  talk.draw(180,115);assert.equal(bubble.hidden,false);
  for(let i=0;i<100;i++)assert.equal(talk.step(people,0).size,2);
  talk.step(people,1.25);talk.draw(180,115);assert.equal(bubble.dataset.speaker,'b');
  assert.equal(talk.step(people,duration-1.26).size,2);
  assert.equal(talk.step(people,.02).size,0);
  talk.draw(180,115);assert.equal(bubble.hidden,true);
  assert.equal(talk.step(people,7.9).size,0,'cooldown blocks immediate restart');
  assert.equal(talk.step(people,.11).size,2);
 });
}
test('header bubbles use a bounded, scroll-following overlay and release cleanly',()=>{
 const {talk,area,people,bubble}=fixture(3,.1,.5);
 assert.equal(area.dataset.crowdTalkArea,'header-right');assert.equal(area.hidden,true);assert.equal(area.children.length,1);
 talk.position({x:400,y:20,w:180,h:115},true);
 assert.equal(area.hidden,false);assert.deepEqual(area.style,{left:'400px',top:'20px',width:'180px',height:'115px'});
 talk.step(people,.05);talk.draw(180,115);assert.equal(bubble.hidden,false);
 talk.position({x:400,y:-120,w:180,h:115},false);assert.equal(area.hidden,true);
 talk.position({x:400,y:20,w:180,h:115},true);assert.equal(area.hidden,false);
 assert.equal(talk.step(people,0).size,2);
 assert.equal(talk.step([people[0]],0).size,0);
 talk.draw(180,115);assert.equal(bubble.hidden,true);
 talk.dispose();assert.equal(area.removed,true);
});
