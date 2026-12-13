// Synthetic credentials and loopback only. Never call external providers.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base=process.env.CB_UI_BASE||'http://127.0.0.1:8794';
assert.match(base,/^http:\/\/127\.0\.0\.1:\d{1,5}$/);
const creds=JSON.parse(readFileSync(process.env.CB_UI_CREDS||'.wrangler/e2e/private/initial-admin.json','utf8'));
const admin=new Map(),guest=new Map();
let count=0;
const check=(label,ok)=>{assert.ok(ok,label);count++;console.log('PASS '+label)};
async function req(j,path,method='GET',fields={},options={}){
 const headers={Origin:options.origin||base};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(method==='POST'){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,...(options.noCsrf?{}:{csrf:j.get('cb_csrf')||''})})}
 const r=await fetch(base+path,{method,headers,body,redirect:'manual'});
 for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');if(p.slice(i+1))j.set(p.slice(0,i),p.slice(i+1));else j.delete(p.slice(0,i))}
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),cache:r.headers.get('cache-control'),referrer:r.headers.get('referrer-policy')};
}
const providers={
 google:{id:'1234567890-fixture.apps.googleusercontent.com',secret:'synthetic-google-secret',host:'https://accounts.google.com'},
 naver:{id:'synthetic-naver-client',secret:'synthetic-naver-secret',host:'https://nid.naver.com'},
 kakao:{id:'b'.repeat(32),secret:'synthetic-kakao-secret',host:'https://kauth.kakao.com'}
};
const section=(html,p)=>html.split('id="oauth-'+p+'"')[1]?.split('</section>')[0]||'';
const revision=(html,p)=>section(html,p).match(/name="revision" value="([^"]+)"/)?.[1]||'';
const form=(p,rev,enabled='1',secret=providers[p].secret,password=creds.password)=>({revision:rev,client_id:providers[p].id,client_secret:secret,enabled,password});
await req(guest,'/login');
check('guest admin GET denied',(await req(guest,'/admin/social')).status===403);
check('guest admin POST denied',(await req(guest,'/admin/social/google','POST',form('google','new'))).status===403);
await req(admin,'/login');
check('admin sign in',(await req(admin,'/login','POST',{account:creds.username,password:creds.password})).status===303);
let page=await req(admin,'/admin/social');
check('admin secret input forms',page.status===200&&page.cache?.includes('no-store')&&Object.keys(providers).every(p=>section(page.body,p).includes('name="client_secret"')&&revision(page.body,p)==='new'));
check('admin form preserves browser Origin',page.referrer==='same-origin');
const header=page.body.match(/<nav aria-label="주 메뉴">([\s\S]*?)<\/nav>/)?.[1]||'';
check('admin navigation home and admin only',JSON.stringify([...header.matchAll(/href="([^"]+)"/g)].map(x=>x[1]))===JSON.stringify(['/','/admin']));
check('cross-origin config blocked',(await req(admin,'/admin/social/google','POST',form('google','new'),{origin:'https://invalid.example'})).status===403);
check('opaque Origin rejected',(await req(admin,'/admin/social/google','POST',form('google','new'),{origin:'null'})).status===403);
check('missing CSRF config blocked',(await req(admin,'/admin/social/google','POST',form('google','new'),{noCsrf:true})).status===403);
check('wrong password config blocked',(await req(admin,'/admin/social/google','POST',form('google','new','1',providers.google.secret,'wrong-password'))).status===403);
for(const p of Object.keys(providers)){
 const r=await req(admin,'/admin/social/'+p,'POST',form(p,'new'));
 check(p+' save',r.status===303&&r.location==='/admin/social');
 page=await req(admin,'/admin/social');
 check(p+' full secret displayed only in admin settings',page.status===200&&section(page.body,p).includes(providers[p].id)&&section(page.body,p).includes(providers[p].secret)&&page.cache?.includes('no-store')&&/^[a-f0-9]{64}$/.test(revision(page.body,p)));
}
check('stale configuration rejected',(await req(admin,'/admin/social/google','POST',form('google','new'))).status===409);
const login=await req(guest,'/login');
check('three configured provider buttons',login.status===200&&Object.keys(providers).every(p=>login.body.includes('action="/auth/'+p+'"')));
for(const p of Object.keys(providers)){
 const entry=await req(guest,'/auth/'+p);check(p+' login page without consent checkbox',entry.status===200&&entry.referrer==='same-origin'&&!entry.body.includes('name="confirm"'));
 const start=await req(guest,'/auth/'+p,'POST'),u=new URL(start.location||base);
 check(p+' OAuth start',start.status===303&&start.referrer==='no-referrer'&&u.origin===providers[p].host&&u.searchParams.get('redirect_uri')===base+'/auth/'+p+'/callback'&&!u.href.includes(providers[p].secret));
 const callback='/auth/'+p+'/callback?'+new URLSearchParams({state:u.searchParams.get('state'),error:'access_denied'});
 const other=p==='google'?'naver':'google';
 check(p+' cross-provider callback rejected',(await req(guest,callback.replace('/auth/'+p+'/','/auth/'+other+'/'))).location==='/auth/'+other+'?result=failed&reason=state');
 check(p+' cancelled callback',(await req(guest,callback)).location==='/auth/'+p+'?result=failed&reason=cancelled');
 check(p+' replay rejected',(await req(guest,callback)).location==='/auth/'+p+'?result=failed&reason=state');
}
page=await req(admin,'/admin/social');
for(const p of Object.keys(providers)){
 check(p+' disable without reentering secret',(await req(admin,'/admin/social/'+p,'POST',form(p,revision(page.body,p),'0',''))).status===303);
 check(p+' disabled login blocked',(await req(guest,'/auth/'+p)).status===403);
}
const off=await req(guest,'/login');
check('disabled providers removed from public login',Object.keys(providers).every(p=>!off.body.includes('href="/auth/'+p+'"')&&!off.body.includes('action="/auth/'+p+'"')));
console.log('PASS '+count+' OAuth settings/HTTP checks (no real provider calls)');
