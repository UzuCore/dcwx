import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:8794';
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
const admin=new Map(),member=new Map(),guest=new Map(),other=new Map();let count=0;
async function req(j,path,method='GET',fields={},options={}){
 const headers={Origin:options.origin||base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(method==='POST'){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,...(options.noCsrf?{}:{csrf:j.get('cb_csrf')||''})});}
 const r=await fetch(base+path,{method,headers,body,redirect:'manual'});for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');if(p.slice(i+1))j.set(p.slice(0,i),p.slice(i+1));else j.delete(p.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),disposition:r.headers.get('content-disposition'),type:r.headers.get('content-type'),cache:r.headers.get('cache-control')};
}
async function upload(j,path,body,name='qa.txt',size=Buffer.byteLength(body),csrf=true){
 const headers={Origin:base,'Content-Type':'application/octet-stream','X-CB-File-Name':encodeURIComponent(name),'X-CB-File-Size':String(size)};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 if(csrf)headers['X-CB-CSRF']=j.get('cb_csrf')||'';
 const response=await fetch(base+path+'/attachments',{method:'POST',headers,body,redirect:'manual'});
 let data;try{data=await response.json();}catch{data={ok:false};}
 return {status:response.status,...data};
}
function check(name,cond){assert.ok(cond,name);console.log('PASS '+name);count++;}
let x=await req(guest,'/health');check('health',x.status===200&&JSON.parse(x.body).engine==='CloudBoard');
x=await req(guest,'/');check('home',x.status===200&&x.body.includes('자유게시판'));
check('guest admin blocked',(await req(guest,'/admin')).status===403);
check('static CSS',(await req(guest,'/style.css')).status===200);
await req(admin,'/login');
check('missing CSRF blocked',(await req(admin,'/login','POST',{account:creds.username,password:'invalid'},{noCsrf:true})).status===403);
check('cross origin blocked',(await req(admin,'/login','POST',{account:creds.username,password:'invalid'},{origin:'https://invalid.example'})).status===403);
check('wrong password blocked',(await req(admin,'/login','POST',{account:creds.username,password:'invalid-test-password'})).status===403);
x=await req(admin,'/login','POST',{account:creds.username,password:creds.password});check('admin login',x.status===303&&x.location==='/admin');
check('admin dashboard',(await req(admin,'/admin')).status===200);
for(const p of ['/admin/settings','/admin/groups','/admin/boards','/admin/users','/admin/audit','/admin/storage'])check(p,(await req(admin,p)).status===200);
x=await req(admin,'/admin/groups','POST',{name:'QA group',sort_order:'5'});check('group create',x.status===303);
x=await req(admin,'/admin/groups');const gid=x.body.match(/QA group<\/td>.*?\/admin\/groups\/(\d+)"/)?.[1];check('group listed',!!gid);
const values={slug:'qa-board',name:'QA board',group_id:gid,skin:'list',categories:'QA,Test',page_size:'10',sort_order:'5',list_level:'0',read_level:'0',write_level:'2',comment_level:'2',download_level:'2',enabled:'1',description:'QA'};
check('board create',(await req(admin,'/admin/boards','POST',values)).status===303);
x=await req(admin,'/admin/boards');const bid=x.body.match(/QA board<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1];check('board listed',!!bid);
const password='LocalOnly-QA-123456';await req(member,'/register');
check('register',(await req(member,'/register','POST',{username:'qa_member',email:'qa@example.invalid',display_name:'QA Member',password,confirm:password})).status===303);
check('member admin blocked',(await req(member,'/admin')).status===403);
check('restricted write blocked',(await req(member,'/board/notice/write')).status===403);
x=await req(member,'/board/qa-board/write','POST',{title:'QA <script> 100% test',body:'<script>alert(1)</script>',category:'QA',pinned:'1'});check('post create',x.status===303&&!!x.location);const post=x.location;
x=await req(member,post);check('HTML escaped',x.status===200&&x.body.includes('&lt;script&gt;')&&!x.body.includes('<script>'));
x=await req(guest,'/board/qa-board?q=100%25');check('literal search',x.status===200&&x.body.includes('QA &lt;script&gt; 100% test')&&!x.body.includes('<span class="notice">공지</span>'));
check('comment create',(await req(member,post+'/comment','POST',{body:'QA reply'})).status===303);
check('comment listed',(await req(member,post)).body.includes('QA reply'));
x=await req(member,'/board/qa-board');check('materialized comment count',x.body.includes('[1]'));
x=await req(member,post);const cid=x.body.match(/\/comment\/(\d+)\/delete"/)?.[1];check('comment delete',(await req(member,post+'/comment/'+cid+'/delete','POST')).status===303);
x=await req(member,'/board/qa-board');check('comment count decremented',!x.body.includes('[1]'));
check('upload without CSRF blocked',(await upload(member,post,'1234567890','qa.txt',10,false)).status===403);
check('upload invalid byte length',(await upload(member,post,'1234567890','qa.txt',9)).status===400);
const first=await upload(member,post,'0123456789','한글 QA.txt');check('R2 streaming upload',first.status===201&&first.ok&&!!first.id);
const file=post+'/attachments/'+first.id;
x=await req(member,file);check('R2 download content',x.status===200&&x.body==='0123456789'&&x.type==='application/octet-stream'&&x.disposition?.startsWith('attachment;')&&x.disposition.includes('UTF-8'));
check('download no-store',x.cache?.includes('no-store'));
check('guest file denied',(await req(guest,file)).status===403);
const pair=await Promise.all([upload(member,post,'a'.repeat(15),'a.txt'),upload(member,post,'b'.repeat(15),'b.txt')]);
check('concurrent quota reservation',pair.filter(y=>y.status===201).length===1&&pair.filter(y=>y.status===409).length===1);
const winner=pair.find(y=>y.status===201);
check('attachment delete',(await req(member,post+'/attachments/'+winner.id+'/delete','POST')).status===303);
check('deleted attachment hidden',(await req(member,post+'/attachments/'+winner.id)).status===404);
const again=await upload(member,post,'z'.repeat(15),'z.txt');check('released quota can be reused',again.status===201);

check('post edit',(await req(member,post+'/edit','POST',{title:'QA edited',body:'edited body',category:'QA'})).status===303);
await req(other,'/register');check('second register',(await req(other,'/register','POST',{username:'qa_other',email:'other@example.invalid',display_name:'Other QA',password,confirm:password})).status===303);
check('other edit blocked',(await req(other,post+'/edit')).status===403);
check('other user upload blocked',(await upload(other,post,'x','x.txt')).status===403);
check('other user deletion blocked',(await req(other,file+'/delete','POST')).status===403);
const oldOther=new Map(other),newPassword='LocalOnly-New-QA-123456';
check('password change',(await req(other,'/account/password','POST',{current:password,password:newPassword,confirm:newPassword})).status===303);
check('prior session revoked',(await req(oldOther,'/account/password')).status===403);
await req(other,'/login');check('old password rejected',(await req(other,'/login','POST',{account:'qa_other',password})).status===403);
check('new password works',(await req(other,'/login','POST',{account:'qa_other',password:newPassword})).status===303);

check('board settings',(await req(admin,'/admin/boards/'+bid,'POST',{...values,read_level:'3',skin:'gallery'})).status===303);
check('read level enforced',(await req(member,post)).status===403);
check('file read level enforced',(await req(member,file)).status===403);
x=await req(guest,'/board/qa-board');check('gallery rendered',x.status===200&&x.body.includes('class="cards"'));
check('admin delete',(await req(admin,post+'/delete','POST')).status===303);
check('deleted hidden',(await req(admin,post)).status===404);
check('deleted post file hidden',(await req(admin,file)).status===404);
x=await req(admin,'/admin/users?q=qa_member');const uid=x.body.match(/\/admin\/users\/(\d+)"/)?.[1];check('member search',!!uid);
check('member block',(await req(admin,'/admin/users/'+uid,'POST',{display_name:'QA Member',level:'3',active:'0'})).status===303);
check('session revoked',(await req(member,'/board/qa-board/write')).status===403);
check('blocked login',(await req(member,'/login','POST',{account:'qa_member',password})).status===403);
check('logout',(await req(admin,'/logout','POST')).status===303);
check('admin logout',(await req(admin,'/admin')).status===403);
console.log('E2E '+count+' passed');
