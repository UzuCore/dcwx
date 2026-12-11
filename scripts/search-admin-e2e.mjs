import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),guest=new Map();let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),cache:r.headers.get('cache-control')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');check('admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
const home=await req(guest,'/');check('global search menu',/<a href="\/search"(?: [^>]*)?><svg[^>]*>[\s\S]*?<\/svg><span>통합 검색<\/span><\/a>/.test(home.body));
const href=(html,label)=>html.match(new RegExp('href="([^"]+)">'+label+'<\\/a>'))?.[1]?.replaceAll('&amp;','&');
const titles=html=>[...html.matchAll(/>(QA search (?:\d{3}|older))<\/a>/g)].map(m=>m[1]);
let page=await req(guest,'/search?q=qa-global-needle&mode=body');
check('first bounded search',page.status===200&&page.cache.includes('no-store')&&titles(page.body).length===20&&titles(page.body)[0]==='QA search 042');
const all=[],cursors=new Set();let windows=0,sawEmpty=false;
while(true){
 assert.ok(++windows<=20,'search cursor must terminate');const t=titles(page.body);all.push(...t);const next=href(page.body,'다음 검색 구간');
 if(!next)break;if(!t.length)sawEmpty=true;assert.ok(!cursors.has(next));cursors.add(next);page=await req(guest,next);assert.equal(page.status,200);
}
check('no duplicates or missing matches across sparse windows',all.length===43&&new Set(all).size===43&&all.at(-1)==='QA search older');
check('empty window offers continuation',sawEmpty);
const board=await req(guest,'/search?q=qa-global-needle&mode=body&board=free');
check('board filter',titles(board.body).length===20&&!board.body.includes('QA search older'));
check('title-only excludes body match',titles((await req(guest,'/search?q=qa-global-needle&mode=title')).body).length===0);
check('literal wildcard not interpreted as SQL wildcard',titles((await req(guest,'/search?q=%25_&mode=all')).body).length===0);
check('invalid cursor rejected',(await req(guest,'/search?q=aa&before=1e9')).status===400);
check('unknown mode rejected',(await req(guest,'/search?q=aa&mode=sql')).status===400);
check('search injection escaped',!(await req(guest,'/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E')).body.includes('<script>alert(1)</script>'));
check('short query not searched',titles((await req(guest,'/search?q=a')).body).length===0);
check('guest audit denied',(await req(guest,'/admin/audit?action=qa.search_admin')).status===403);
const dash=await req(admin,'/admin');check('admin dashboard grouping and current page',dash.status===200&&dash.body.includes('href="/admin" class="active" aria-current="page"')&&dash.body.includes('최근 운영 기록')&&dash.body.includes('예약 포함 용량'));
const trash=await req(admin,'/admin/posts?trash=1');check('trash nav current',trash.body.includes('href="/admin/posts?trash=1" class="active" aria-current="page"'));
const targets=html=>[...html.matchAll(/>(qa-audit-\d{3})<\/td>/g)].map(m=>m[1]);
const audit=await req(admin,'/admin/audit?action=qa.search_admin');
const first=targets(audit.body);check('exact action filter',first.length===100&&first[0]==='qa-audit-205'&&!audit.body.includes('qa-other-audit'));
const secondHref=href(audit.body,'다음');check('audit cursor next',!!secondHref);
const second=await req(admin,secondHref),b=targets(second.body);check('audit second page',b.length===100&&b[0]==='qa-audit-105');
const third=await req(admin,href(second.body,'다음')),c=targets(third.body);check('audit third page',c.length===5&&c.at(-1)==='qa-audit-001'&&new Set([...first,...b,...c]).size===205);
check('audit previous page',JSON.stringify(targets((await req(admin,href(second.body,'이전'))).body))===JSON.stringify(first));
check('audit invalid action rejected',(await req(admin,'/admin/audit?action=%25')).status===400);
console.log('Search/admin E2E '+count+' passed');
