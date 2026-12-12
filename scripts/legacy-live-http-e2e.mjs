// Disposable local Pages with an isolated restored database. No remote writes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const base='http://127.0.0.1:8797',root=process.env.CB_LIVE_REVIEW||'';
assert.match(root,/CloudBoard-live-v40-[a-f0-9]{32}$/);
const cases=JSON.parse(readFileSync(join(root,'public-cases.json'),'utf8'));
const guest=new Map(),member=new Map(),other=new Map();let count=0;
const check=(name,ok)=>{assert.ok(ok,name);console.log('PASS '+name);count++};
async function req(j,path,fields){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''})}
 const r=await fetch(base+path,{method:fields?'POST':'GET',headers,body,redirect:'manual'});
 for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');if(p.slice(i+1))j.set(p.slice(0,i),p.slice(i+1));else j.delete(p.slice(0,i))}
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
async function upload(j,path,body){
 const r=await fetch(base+path+'/attachments',{method:'POST',headers:{Origin:base,'Content-Type':'application/octet-stream','X-CB-File-Name':'fixture.txt','X-CB-File-Size':String(Buffer.byteLength(body)),'X-CB-CSRF':j.get('cb_csrf')||'',Cookie:[...j].map(([k,v])=>k+'='+v).join('; ')},body,redirect:'manual'});
 const result=await r.json();return {status:r.status,...result};
}
const h=await req(guest,'/health');check('isolated release version',h.status===200&&JSON.parse(h.body).version==='0.35.0-dev.40');
for(const [jar,suffix] of [[member,'one'],[other,'two']]){
 await req(jar,'/register');const password='fixture-only-password';
 const r=await req(jar,'/register',{username:'fixture_live_'+suffix,email:'fixture-live-'+suffix+'@invalid.test',display_name:'Local Fixture',password,confirm:password});
 check('fixture registration '+suffix,r.status===303&&!!jar.get('cb_session'));
}
for(const slug of ['patch','membership','photo']){
 const url='/board/'+slug;
 const list=await req(member,url);check(slug+' ordinary member board and write button',list.status===200&&list.body.includes('href="'+url+'/write"')&&!list.body.includes('이전 자료 · 읽기 전용'));
 check(slug+' guest write denied',(await req(guest,url+'/write')).status===403);
 check(slug+' write form',(await req(member,url+'/write')).status===200);
 const title='Fixture post '+slug,r=await req(member,url+'/write',{title,body:'Fixture body '+slug});
 check(slug+' post created',r.status===303&&r.location?.startsWith(url+'/post/'));const post=r.location;
 // The migrated board may contain more pinned notices than one page.
 // Verify the new post through ordinary list search without changing notices.
 check(slug+' new post visible in list search',(await req(member,url+'?mode=title&q='+encodeURIComponent(title))).body.includes(title));
 check(slug+' own edit form',(await req(member,post+'/edit')).status===200);
 check(slug+' other member edit denied',(await req(other,post+'/edit')).status===403);
 check(slug+' edit',(await req(member,post+'/edit',{title:title+' updated',body:'Updated fixture body'})).status===303);
 check(slug+' edited content visible',(await req(member,post)).body.includes('Updated fixture body'));
 const file=await upload(member,post,'fixture attachment '+slug);
 check(slug+' R2 upload',file.status===201&&file.ok&&file.id);
 const download=await req(member,post+'/attachments/'+file.id);
 check(slug+' R2 download',download.status===200&&download.body==='fixture attachment '+slug);
 check(slug+' attachment delete',(await req(member,post+'/attachments/'+file.id+'/delete',{})).status===303);
 check(slug+' comment create',(await req(member,post+'/comment',{body:'Fixture comment'})).status===303);
 const detail=await req(member,post),cid=detail.body.match(/\/comment\/(\d+)\/delete"/)?.[1];
 check(slug+' comment shown',detail.body.includes('Fixture comment')&&!!cid);
 check(slug+' comment edit',(await req(member,post+'/comment/'+cid+'/edit',{body:'Edited fixture comment'})).status===303);
 check(slug+' comment delete',(await req(member,post+'/comment/'+cid+'/delete',{})).status===303);
 check(slug+' post delete',(await req(member,post+'/delete',{})).status===303);
 check(slug+' deleted post hidden',(await req(member,post)).status===404);
}
check('membership guest remains restricted',[403,404].includes((await req(guest,'/board/membership')).status));
const first=cases[0],old='/board/'+first.slug+'/post/'+first.id;
check('comment on imported post',(await req(member,old+'/comment',{body:'Fixture comment on original'})).status===303);
const original=await req(member,old);
check('new comment on imported post shown',original.body.includes('Fixture comment on original'));
const commentId=original.body.match(/\/comment\/(\d+)\/delete"/)?.[1];
check('new comment on imported post removable',!!commentId&&(await req(member,old+'/comment/'+commentId+'/delete',{})).status===303);
for(const c of cases){
 const r=await req(guest,'/board/'+c.slug+'/post/'+c.id);
 check('historical post '+c.id,r.status===200&&c.images.every(x=>r.body.includes('src="'+x+'"'))&&c.files.every(x=>r.body.includes('href="'+x+'"'))&&!r.body.includes('이전 자료 · 읽기 전용'));
}
console.log('PASS '+count+' released-board local HTTP checks');
