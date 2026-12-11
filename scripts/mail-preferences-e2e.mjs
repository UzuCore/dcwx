// Localhost fixture only. No provider connection or actual email sending.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),other=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),cache:r.headers.get('cache-control')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
for(const [j,account,password] of [[admin,creds.username,creds.password],[member,'qa_service_owner','QA-service-test-1234'],[other,'qa_service_staff','QA-service-test-1234']]){
 await req(j,'/login');check('mail fixture login',(await req(j,'/login',{account,password})).status===303);
}
await req(guest,'/');
const path='/account/mail-preferences',status='/admin/mail';
check('guest has no access',(await req(guest,path)).status===403&&(await req(guest,status)).status===403);
check('member cannot see aggregate admin controls',(await req(member,status)).status===403);
const initial=await req(admin,status);
check('mail diagnostics are private and unconfigured',initial.status===200&&initial.cache.includes('no-store')&&initial.body.includes('미설정·중지')&&initial.body.includes('0 / 5000'));
check('diagnostics never display credentials or subscriber addresses',!initial.body.includes('RESEND_API_KEY')&&!initial.body.includes('@example.invalid'));
check('admin cannot use member preferences',(await req(admin,path)).status===403);
check('account has mail preferences link',(await req(member,'/account')).body.includes(path));
check('verified synthetic member is not opted in by default',(await req(member,path)).body.includes('name="confirm"'));
check('unverified member cannot opt in',(await req(other,path)).body.includes('등록 이메일 인증을 먼저 완료')&&(await req(other,path+'/subscribe',{confirm:'1'})).status===409);
check('explicit consent required',(await req(member,path+'/subscribe',{confirm:'0'})).status===400);
check('consent CSRF and Origin protected',(await req(member,path+'/subscribe',{confirm:'1'},{noCsrf:true})).status===403&&(await req(member,path+'/subscribe',{confirm:'1'},{origin:'https://example.invalid'})).status===403);
check('member opt-in recorded',(await req(member,path+'/subscribe',{confirm:'1'})).status===303&&(await req(member,path)).body.includes('수신 동의 철회'));
check('duplicate opt-in does not add another subscriber',(await req(member,path+'/subscribe',{confirm:'1'})).status===303&&(await req(admin,status)).body.includes('1 / 5000'));
check('other account cannot revoke this subscription',(await req(other,path+'/revoke',{user_id:'1'})).status===303&&(await req(admin,status)).body.includes('1 / 5000'));
check('revoke CSRF protected',(await req(member,path+'/revoke',{},{noCsrf:true})).status===403);
check('opt out immediately',(await req(member,path+'/revoke',{})).status===303&&(await req(admin,status)).body.includes('0 / 5000'));
check('member can opt in again explicitly',(await req(member,path+'/subscribe',{confirm:'1'})).status===303);
check('unconfigured verification and reset are still disabled',(await req(other,'/account/email/request',{})).status===403&&(await req(guest,'/password-reset')).status===403);
check('no arbitrary sender endpoint',(await req(admin,'/admin/mail/send',{to:'fixture@invalid.test'})).status===404);
check('no bulk sending endpoint',(await req(admin,'/admin/mail/bulk',{confirm:'1'})).status===404);
check('provider remains unused',(await req(admin,status)).body.includes('0 / 20')&&(await req(admin,status)).body.includes('0 / 300'));
console.log('Mail preferences E2E '+count+' passed');
