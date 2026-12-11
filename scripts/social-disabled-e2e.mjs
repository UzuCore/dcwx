// Localhost, unconfigured provider and synthetic existing QA accounts only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),cache:r.headers.get('cache-control'),referrer:r.headers.get('referrer-policy')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
for(const [j,account,password] of [[admin,creds.username,creds.password],[member,'qa_service_owner','QA-service-test-1234']]){
 await req(j,'/login');check('existing local fixture login',(await req(j,'/login',{account,password})).status===303);
}
const login=await req(guest,'/login');check('unconfigured social sign-in link omitted',login.status===200&&!login.body.includes('href="/auth/google"'));
const adminPath='/admin/social',accountPath='/account/social',auth='/auth/google';
check('anonymous and member cannot read admin diagnostics',(await req(guest,adminPath)).status===403&&(await req(member,adminPath)).status===403);
const status=await req(admin,adminPath);check('admin diagnostics unconfigured and private',status.status===200&&status.cache.includes('no-store')&&status.body.includes('미설정·중지')&&status.body.includes('0 / 5000')&&status.body.includes('0 / 1000'));
check('diagnostics do not expose secret names or provider subjects',!status.body.includes('GOOGLE_CLIENT_SECRET')&&!status.body.includes('@invalid.test'));
check('guest and admin cannot manage member social account',(await req(guest,accountPath)).status===403&&(await req(admin,accountPath)).status===403);
check('member account contains social settings link',(await req(member,'/account')).body.includes(accountPath));
const account=await req(member,accountPath);check('member social setting displays disabled state',account.status===200&&account.body.includes('아직 활성화되지 않았습니다')&&!account.body.includes(accountPath+'/link'));
check('disabled sign-in page denied',(await req(guest,auth)).status===403);
check('disabled sign-in start denied without provider redirect',(await req(guest,auth,{confirm:'1'})).status===403);
check('disabled member linking denied',(await req(member,accountPath+'/link',{confirm:'1'})).status===403);
check('disabled admin linking denied',(await req(admin,accountPath+'/link',{confirm:'1'})).status===403);
const cb=await req(guest,auth+'/callback?code=synthetic-callback-marker&state='+'a'.repeat(64)+'&next=https%3A%2F%2Fexample.invalid');
check('unconfigured callback denied and not reflected',cb.status===403&&cb.referrer==='no-referrer'&&cb.cache.includes('no-store')&&!cb.body.includes('synthetic-callback-marker')&&!cb.location);
check('cross-origin form denied',(await req(member,accountPath+'/link',{confirm:'1'},{origin:'https://example.invalid'})).status===403);
check('CSRF protection remains active',(await req(member,accountPath+'/link',{confirm:'1'},{noCsrf:true})).status===403);
check('guest cannot disconnect an account',(await req(guest,accountPath+'/unlink',{confirm:'1'})).status===403);
check('no automatic account creation endpoint',(await req(guest,auth+'/register')).status===404);
check('no pending attempts or links created',(await req(admin,adminPath)).body.includes('0 / 5000')&&(await req(admin,adminPath)).body.includes('0 / 1000'));
console.log('Social disabled E2E '+count+' passed');
