import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Exercise the exact classic-script conversation controller without waiting
// a minute or adding a production test API or another asset dependency.
const source=readFileSync(new URL('../public/crowd.js',import.meta.url),'utf8');
const start=source.indexOf(' function createTalk(side){'),end=source.indexOf('\n const colors=[',start);
assert.ok(start>=0&&end>start);
function fixture(side,roll){
 const createElement=()=>({dataset:{},style:{},children:[],hidden:false,appendChild(x){this.children.push(x);return x},setAttribute(){},remove(){this.removed=true}});
 const layer=createElement(),math=Object.create(Math);
 math.random=()=>roll;
 const createTalk=runInNewContext(source.slice(start,end)+'\ncreateTalk',{document:{createElement},layer,headerLayer:layer,Math:math,random:(a,b)=>a+math.random()*(b-a),clamp:(v,a,b)=>Math.max(a,Math.min(b,v))});
 const talk=createTalk(side),area=layer.children[0],people=[{x:60,y:85,scale:1},{x:84,y:85,scale:1}];
 return {talk,area,people,bubble:area.children[0]};
}
for(const [label,roll,duration] of [['minimum',0,5],['normal',.5,12.5],['near maximum',.99999,19.99985]]){
 test('conversation duration: '+label,()=>{
  const {talk,people,bubble}=fixture(2,roll);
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
 const {talk,area,people,bubble}=fixture(3,.1);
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

test('two walkers accept a third and fourth, take turns and stop within 20s',()=>{
 const {talk,people,bubble}=fixture(0,.99999);
 const c={x:135,y:85,scale:1},d={x:195,y:85,scale:1},e={x:255,y:85,scale:1};
 people.push(c,d,e);
 assert.equal(talk.step(people,.05).size,2);
 c.x=102;assert.equal(talk.step(people,.05).size,3);
 d.x=120;assert.equal(talk.step(people,.05).size,4);
 e.x=132;assert.equal(talk.step(people,.05).size,4);
 talk.draw(180,115);assert.equal(bubble.dataset.members,'4');
 const spoken=new Set([bubble.dataset.speaker]);
 for(let i=0;i<4;i++){talk.step(people,1.2);talk.draw(180,115);spoken.add(bubble.dataset.speaker)}
 assert.equal(spoken.size,4);
 assert.equal(talk.step(people,15.1).size,0);
 talk.draw(180,115);assert.equal(bubble.hidden,true);
});
test('late joining extends a short conversation without exceeding 20 seconds',()=>{
 const {talk,people,bubble}=fixture(2,0);
 assert.equal(talk.step(people,.05).size,2);
 talk.step(people,4.8);
 people.push({x:108,y:85,scale:1});
 assert.equal(talk.step(people,.05).size,3);
 talk.draw(180,115);assert.equal(bubble.dataset.members,'3');
 assert.equal(talk.step(people,3).size,3);
 assert.equal(talk.step(people,.7).size,0);
});
test('two nearby pairs may merge into one group but distant groups stay separate',()=>{
 const {talk,people,bubble,area}=fixture(0,.5);
 const c={x:140,y:85,scale:1},d={x:164,y:85,scale:1};people.push(c,d);
 assert.equal(talk.step(people,.05).size,4);talk.draw(200,115);
 assert.equal(bubble.dataset.members,'2');assert.equal(area.children[1].hidden,false);
 c.x=102;d.x=126;assert.equal(talk.step(people,.05).size,4);talk.draw(200,115);
 assert.equal(bubble.dataset.members,'4');assert.equal(area.children[1].hidden,true);
});
test('removed group members are released while remaining participants keep talking',()=>{
 const {talk,people,bubble}=fixture(2,.5);
 people.push({x:108,y:85,scale:1});
 assert.equal(talk.step(people,.05).size,3);people.pop();
 assert.equal(talk.step(people,0).size,2);talk.draw(180,115);
 assert.equal(bubble.dataset.members,'2');
});
