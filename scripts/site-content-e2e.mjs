// Run only with the isolated localhost E2E database and disposable admin.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),guest=new Map(),member=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),cache:r.headers.get('cache-control')};
}
async function login(j,account,password){await req(j,'/login');return req(j,'/login',{account,password});}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
check('content QA admin login',(await login(admin,creds.username,creds.password)).status===303);
check('member login',(await login(member,'qa_access_reader','QA-access-test-1234')).status===303);
const root='/admin/site-content';
check('content disabled initially',(await req(guest,'/faq')).status===404);
check('guest admin content denied',(await req(guest,root)).status===403);
check('member admin content denied',(await req(member,root+'/page')).status===403);
const record=(slug,title,body='',extra={})=>({slug,title,body,enabled:'1',min_level:'0',sort_order:'0',starts_at:'',ends_at:'',href:'',...extra});
const add=(kind,data,j=admin,opts={})=>req(j,root+'/'+kind,data,opts);
check('invalid links rejected',(await add('menu',record('unsafe','Unsafe','',{href:'javascript:alert(1)'}))).status===400);
check('invalid schedule rejected',(await add('page',record('bad-date','Bad date','x',{starts_at:'2099-02-30T01:00'}))).status===400);
check('cross-origin changes denied',(await add('faq',record('csrf-test','Q','A'),admin,{origin:'https://example.invalid'})).status===403);
check('csrf changes denied',(await add('faq',record('csrf-test','Q','A'),admin,{noCsrf:true})).status===403);
check('member cannot create',(await add('page',record('no-write','No write','x'),member)).status===403);
check('page created',(await add('page',record('qa-about','QA About','Plain content <script>alert(1)</script>'))).status===303);
check('private page created',(await add('page',record('qa-private','QA restricted page','QA private content',{min_level:'3'}))).status===303);
check('future page created',(await add('page',record('qa-future','QA future page','QA future content',{starts_at:'2099-12-31T00:00'}))).status===303);
check('menu created',(await add('menu',record('qa-about-link','QA About menu','',{href:'/content/qa-about'}))).status===303);
check('restricted target menu created',(await add('menu',record('qa-private-link','QA restricted menu','',{href:'/content/qa-private'}))).status===303);
check('future target menu created',(await add('menu',record('qa-future-link','QA future menu','',{href:'/content/qa-future'}))).status===303);
check('FAQ created',(await add('faq',record('qa-question','QA FAQ question','QA FAQ answer'))).status===303);
check('banner created',(await add('banner',record('qa-banner','QA Banner','QA Banner body',{href:'/content/qa-about'}))).status===303);
check('popup created',(await add('popup',record('qa-popup','QA Popup','QA Popup body'))).status===303);
check('expired banner created',(await add('banner',record('qa-expired','QA expired banner','Do not show',{ends_at:'2000-01-01T00:00'}))).status===303);
check('duplicate slug denied',(await add('page',record('qa-about','Duplicate','x'))).status===409);
check('draft configuration hidden until enabled',(await req(guest,'/content/qa-about')).status===404&&!(await req(guest,'/')).body.includes('QA Banner body'));
check('enable site publishing',(await req(admin,root+'/switch',{enabled:'1'})).status===303);
const home=await req(guest,'/');
check('home menu banner popup visible',home.body.includes('QA About menu')&&home.body.includes('QA Banner body')&&home.body.includes('QA Popup body')&&home.body.includes('/site-popup.js'));
check('restricted, future and expired promotions hidden',!home.body.includes('QA restricted menu')&&!home.body.includes('QA future menu')&&!home.body.includes('QA expired banner'));
const page=await req(guest,'/content/qa-about');
check('public page text is escaped',page.status===200&&page.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;')&&!page.body.includes('<script>alert(1)</script>')&&page.cache.includes('no-store'));
check('restricted direct page denied',(await req(member,'/content/qa-private')).status===404&&(await req(guest,'/content/qa-private')).status===404);
check('admin can view published restricted page',(await req(admin,'/content/qa-private')).status===200);
check('scheduled direct page denied',(await req(admin,'/content/qa-future')).status===404);
check('FAQ visible',(await req(guest,'/faq')).body.includes('QA FAQ answer'));
check('content list excludes restricted and future pages',!(await req(guest,'/content')).body.includes('QA restricted page')&&!(await req(guest,'/content')).body.includes('QA future page'));
const list=await req(admin,root+'/page'),id=list.body.match(/qa-about<\/td>.*?\/admin\/site-content\/page\/(\d+)"[^>]*>수정/)?.[1];
check('page management link found',!!id);
const edit=await req(admin,root+'/page/'+id),rev=edit.body.match(/name="revision" value="(\d+)"/)?.[1];
check('page edit revision provided',!!rev);
check('hide page',(await req(admin,root+'/page/'+id,{...record('qa-about','QA About','Updated',{enabled:'0'}),revision:rev})).status===303);
check('stale edit rejected',(await req(admin,root+'/page/'+id,{...record('qa-about','Stale edit','x'),revision:rev})).status===409);
check('hidden page and dependent menu removed',(await req(guest,'/content/qa-about')).status===404&&!(await req(guest,'/')).body.includes('QA About menu'));
check('audit records created',(await req(admin,'/admin/audit?action=content.create')).body.includes('page:qa-about')&&(await req(admin,'/admin/audit?action=content.update')).body.includes('page:qa-about'));
check('global switch disables all extras',(await req(admin,root+'/switch',{enabled:'0'})).status===303&&(await req(guest,'/faq')).status===404&&!(await req(guest,'/')).body.includes('QA Popup body'));
check('restore published test mode for browser QA',(await req(admin,root+'/switch',{enabled:'1'})).status===303);
console.log('Site content E2E '+count+' passed');
