// Local-only authenticated HTTP regression on a disposable restored database.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseFragment} from 'parse5';
const root=process.env.CB_OWNERSHIP_REVIEW||'',base='http://127.0.0.1:8797';
assert.match(root,/CloudBoard-ownership-v41-[a-f0-9]{32}$/);
const fixture=JSON.parse(readFileSync(join(root,'cases.json'),'utf8'));
const owner=new Map([['cb_session',fixture.token]]),other=new Map([['cb_session',fixture.otherToken]]),guest=new Map();
let count=0;
const check=(label,ok)=>{assert.ok(ok,label);count++;console.log('PASS '+label)};
async function req(j,path,fields){
 const headers={Origin:base,Cookie:[...j].map(([k,v])=>k+'='+v).join('; ')};
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''})}
 const r=await fetch(base+path,{method:fields?'POST':'GET',headers,body,redirect:'manual'});
 for(const raw of r.headers.getSetCookie()){const p=raw.split(';')[0],i=p.indexOf('=');if(p.slice(i+1))j.set(p.slice(0,i),p.slice(i+1));else j.delete(p.slice(0,i))}
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
function formFields(html){
 const fields={};
 function visit(n){
  const a=Object.fromEntries((n.attrs||[]).map(x=>[x.name,x.value]));
  if(n.tagName==='textarea'&&a.name)fields[a.name]=(n.childNodes||[]).map(x=>x.value||'').join('');
  if(n.tagName==='input'&&a.name&&(!['checkbox','radio'].includes(a.type)||Object.hasOwn(a,'checked')))fields[a.name]=a.value||'';
  if(n.tagName==='select'&&a.name){const opts=(n.childNodes||[]).filter(x=>x.tagName==='option'),opt=opts.find(x=>x.attrs.some(y=>y.name==='selected'))||opts[0];fields[a.name]=opt?.attrs.find(x=>x.name==='value')?.value||''}
  for(const c of n.childNodes||[])visit(c);
 }
 visit(parseFragment(html));return fields;
}
const path=p=>'/board/'+p.slug+'/post/'+p.id;
check('version',JSON.parse((await req(guest,'/health')).body).version==='0.35.0-dev.41');
await req(owner,'/account');await req(other,'/account');
for(const p of fixture.candidates){
 const r=await req(owner,path(p)),edit=await req(owner,path(p)+'/edit');
 check('owner detail and edit form '+p.id,r.status===200&&r.body.includes('href="'+path(p)+'/edit"')&&edit.status===200);
 const f=formFields(edit.body);
 check('original image references '+p.id,p.images.every(x=>f.body?.includes(x)));
}
const p=fixture.selected,url=path(p),forbidden=fixture.otherPost;
check('other member cannot edit',(await req(other,url+'/edit')).status===403);
check('other member cannot delete',(await req(other,url+'/delete',{})).status===403);
check('owner cannot edit unrelated member post',(await req(owner,path(forbidden)+'/edit')).status===403);
check('guest cannot edit',(await req(guest,url+'/edit')).status===403);
let edit=await req(owner,url+'/edit'),f=formFields(edit.body);
check('edit body format',f.body_format==='html'&&!!f.body);
check('title-only edit',(await req(owner,url+'/edit',{...f,title:'Local title-only fixture'})).status===303);
let detail=await req(owner,url);check('title-only retains historical images',detail.body.includes('Local title-only fixture')&&p.images.every(x=>detail.body.includes('src="'+x+'"')));
edit=await req(owner,url+'/edit');f=formFields(edit.body);
check('body edit',(await req(owner,url+'/edit',{...f,body:f.body+'<p>Local ownership edit fixture</p>'})).status===303);
detail=await req(owner,url);check('new body visible and existing images retained',detail.body.includes('Local ownership edit fixture')&&p.images.every(x=>detail.body.includes('src="'+x+'"')));
const cm=fixture.comment,commentUrl=path({slug:cm.slug,id:cm.post_id})+'/comment/'+cm.id;
check('own historical comment edit form',(await req(owner,commentUrl+'/edit')).status===200);
check('own historical comment edit',(await req(owner,commentUrl+'/edit',{body:'Local original comment edit'})).status===303);
check('edited historical comment visible',(await req(owner,path({slug:cm.slug,id:cm.post_id}))).body.includes('Local original comment edit'));
check('own historical comment delete',(await req(owner,commentUrl+'/delete',{})).status===303);
check('own historical post delete',(await req(owner,url+'/delete',{})).status===303);
check('deleted original hidden',(await req(owner,url)).status===404);
console.log('PASS '+count+' historical ownership HTTP checks');
