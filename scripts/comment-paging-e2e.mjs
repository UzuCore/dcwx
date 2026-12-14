// Isolated loopback regression. Requires comment-paging.sql fixture.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'parse5';
const base='http://127.0.0.1:8794',admin=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);console.log('PASS '+name);count++}
async function req(j,path,fields){
 const headers={Origin:base,'Sec-Purpose':'prefetch'};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''})}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual',signal:AbortSignal.timeout(20000)});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i))}
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
function* walk(n){yield n;for(const c of n.childNodes||[])yield* walk(c)}
const text=n=>n.nodeName==='#text'?n.value:(n.childNodes||[]).map(text).join('');
const nodes=body=>[...walk(parse(body))];
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');
check('actual administrator login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
const settings=await req(admin,'/admin/settings'),form=nodes(settings.body).find(n=>n.tagName==='form'&&attr(n,'action')==='/admin/settings');
assert.ok(form);
const fields={};
for(const n of walk(form)){
 const name=attr(n,'name');if(!name)continue;
 if(n.tagName==='input'&&attr(n,'type')!=='submit'&&(attr(n,'type')!=='checkbox'&&attr(n,'type')!=='radio'||attr(n,'checked')!==undefined))fields[name]=attr(n,'value')??'';
 if(n.tagName==='textarea')fields[name]=text(n);
 if(n.tagName==='select'){const options=[...walk(n)].filter(x=>x.tagName==='option'),option=options.find(x=>attr(x,'selected')!==undefined)??options[0];fields[name]=attr(option,'value')??text(option)}
}
check('administrator shows paging enabled and 100 per page',fields.comment_paging_enabled==='1'&&fields.comment_page_size==='100');
check('guest cannot view administrator settings',(await req(guest,'/admin/settings')).status===403);
const board=await req(guest,'/board/free'),post=nodes(board.body).find(n=>n.tagName==='a'&&text(n).trim()==='QA comment paging');
assert.ok(post);const path=attr(post,'href');assert.match(path,/^\/board\/free\/post\/\d+$/);
function info(body){
 const n=nodes(body),comments=n.filter(x=>x.tagName==='div'&&/^comment-\d+$/.test(attr(x,'id')??'')&&(attr(x,'class')??'').split(/\s+/).includes('comment')).map(x=>Number(attr(x,'id').slice(8)));
 const next=n.find(x=>x.tagName==='a'&&text(x)==='다음 댓글'),prev=n.find(x=>x.tagName==='a'&&text(x)==='이전 댓글');
 return {comments,next:next?attr(next,'href'):null,prev:prev?attr(prev,'href'):null};
}
const read=async(j=guest,p=path)=>{const r=await req(j,p.split('#')[0]);assert.equal(r.status,200);return info(r.body)};
const first=await read();check('default guest page renders exactly 100 visible comments',first.comments.length===100&&!!first.next&&!first.prev);
const second=await read(guest,first.next);check('next page renders remaining 94 public comments',second.comments.length===94&&!!second.prev&&!second.next);
const back=await read(guest,second.prev);check('previous page reproduces first page',JSON.stringify(back.comments)===JSON.stringify(first.comments));
check('administrator sees first 100 including private comments',(await read(admin)).comments.length===100);
const save=(enabled,size)=>req(admin,'/admin/settings',{...fields,comment_paging_enabled:enabled,comment_page_size:size});
check('non-admin settings write denied',(await req(guest,'/admin/settings',{...fields,comment_paging_enabled:'0',comment_page_size:'1'})).status===403);
check('out of range rejected without settings change',(await save('1','1001')).status===400&&(await read()).comments.length===100);
check('invalid toggle rejected',(await save('2','100')).status===400);
check('custom page size saved',(await save('1','37')).status===303);
const custom=await read();check('custom page displays 37 comments with next link',custom.comments.length===37&&!!custom.next);
check('custom size visible in admin form',nodes((await req(admin,'/admin/settings')).body).some(n=>attr(n,'name')==='comment_page_size'&&attr(n,'value')==='37'));
check('paging can be disabled',(await save('0','37')).status===303);
const all=await read(),adminAll=await read(admin);
check('disabled paging shows all visible public comments with no controls',all.comments.length===194&&!all.next&&!all.prev);
check('private comments remain accessible only to authorized administrator',adminAll.comments.length===215&&!adminAll.next&&!adminAll.prev&&all.comments.every(id=>adminAll.comments.includes(id)));
check('re-enable default paging',(await save('1','100')).status===303&&(await read()).comments.length===100);
console.log('Comment paging '+count+' passed');
