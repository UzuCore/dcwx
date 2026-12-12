// Localhost only: draft review and aggregate consent checks. No external delivery.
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
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),cache:r.headers.get('cache-control')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
for(const [j,account,password] of [[admin,creds.username,creds.password],[member,'qa_service_owner','QA-service-test-1234']]){
 await req(j,'/login');check('announcement fixture login',(await req(j,'/login',{account,password})).status===303);
}
await req(guest,'/');
const root='/admin/mail-announcements',prefs='/account/mail-preferences';
const draft={subject:'QA service notice',body:'First line\n<script>literal</script>'};
check('guest and member cannot see plans',(await req(guest,root)).status===403&&(await req(member,root)).status===403);
check('mail administration links to planning',(await req(admin,'/admin/mail')).body.includes(root));
const initial=await req(admin,root);
check('only aggregate and hypothetical budget shown',initial.status===200&&initial.cache.includes('no-store')&&initial.body.includes('1명')&&initial.body.includes('0 (발송 비활성)')&&!initial.body.includes('@invalid.test')&&!initial.body.includes('qa_service_owner'));
check('guest and member cannot create',(await req(guest,root,draft)).status===403&&(await req(member,root,draft)).status===403);
check('CSRF and cross-origin create refused',(await req(admin,root,draft,{noCsrf:true})).status===403&&(await req(admin,root,draft,{origin:'https://example.invalid'})).status===403);
check('invalid text rejected',(await req(admin,root,{...draft,subject:'a\nb'})).status===400&&(await req(admin,root,{...draft,body:'x'.repeat(4001)})).status===400);
const created=await req(admin,root,{...draft,status:'reviewed',reviewed_count:'999',to:'unrequested@invalid.test'});
check('create always draft',created.status===303&&new RegExp('^'+root+'/[1-9][0-9]*$').test(created.location||''));
const path=created.location;
let detail=await req(admin,path);
check('preview text escaped, no send or supplied address',detail.body.includes('QA service notice')&&detail.body.includes('&lt;script&gt;literal&lt;/script&gt;')&&!detail.body.includes('<script>literal</script>')&&!detail.body.includes('unrequested@invalid.test')&&detail.body.includes('수정 번호 0')&&detail.body.includes('상태: 초안'));
check('direct detail is protected',(await req(member,path)).status===403&&(await req(guest,path)).status===403);
check('review confirmation required',(await req(admin,path+'/review',{revision:'0'})).status===400);
check('edit preserves draft state',(await req(admin,path+'/edit',{revision:'0',subject:'QA revised notice',body:'New plain text'})).status===303);
check('stale edit and review denied',(await req(admin,path+'/edit',{revision:'0',...draft})).status===409&&(await req(admin,path+'/review',{revision:'0',confirm:'1'})).status===409);
check('nonadmin review refused',(await req(member,path+'/review',{revision:'1',confirm:'1'})).status===403);
check('record review with current aggregate',(await req(admin,path+'/review',{revision:'1',confirm:'1',reviewed_count:'5000'})).status===303);
check('reviewed plan cannot send while provider disabled',(await req(admin,path+'/send',{revision:'2',processed:'0',confirm:'1'})).status===409&&(await req(member,path+'/send',{revision:'2',processed:'0',confirm:'1'})).status===403);
detail=await req(admin,path);check('reviewed content and actual count frozen',detail.body.includes('검토 완료 (발송 안 됨)')&&detail.body.includes('검토 당시 동의 회원 1명')&&detail.body.includes('수정 번호 2')&&!detail.body.includes(path+'/edit'));
check('reviewed plan cannot edit or review again',(await req(admin,path+'/edit',{revision:'2',...draft})).status===409&&(await req(admin,path+'/review',{revision:'2',confirm:'1'})).status===409);
check('withdraw consent immediately reflected',(await req(member,prefs+'/revoke',{})).status===303);
detail=await req(admin,path);check('current audience changes without rewriting reviewed count',detail.body.includes('검토 당시 동의 회원 1명')&&detail.body.includes('<td>0명</td>'));
check('reopen requires confirmation',(await req(admin,path+'/reopen',{revision:'2'})).status===400);
check('reopen invalidates review',(await req(admin,path+'/reopen',{revision:'2',confirm:'1'})).status===303);
detail=await req(admin,path);check('draft restored with no historical approval',detail.body.includes('수정 번호 3')&&detail.body.includes('상태: 초안')&&!detail.body.includes('검토 당시 동의 회원'));
check('re-review uses latest consent',(await req(admin,path+'/review',{revision:'3',confirm:'1'})).status===303&&(await req(admin,path)).body.includes('검토 당시 동의 회원 0명'));
check('cancel requires confirmation and current revision',(await req(admin,path+'/cancel',{revision:'4'})).status===400&&(await req(admin,path+'/cancel',{revision:'3',confirm:'1'})).status===409);
check('cancel preserves reviewed record',(await req(admin,path+'/cancel',{revision:'4',confirm:'1'})).status===303);
detail=await req(admin,path);check('cancelled text and history retained, no action forms',detail.body.includes('상태: 취소')&&detail.body.includes('QA revised notice')&&detail.body.includes('검토 당시 동의 회원 0명')&&!detail.body.includes(path+'/reopen')&&!detail.body.includes(path+'/cancel'));
check('cancelled cannot change or reopen',(await req(admin,path+'/edit',{revision:'5',...draft})).status===409&&(await req(admin,path+'/reopen',{revision:'5',confirm:'1'})).status===409);
check('disabled sending and deletion actions',(await req(admin,path+'/send',{revision:'5',processed:'0',confirm:'1'})).status===409&&(await req(admin,path+'/delete',{revision:'5',confirm:'1'})).status===404);
check('provider remains unused',(await req(admin,'/admin/mail')).body.includes('0 / 20')&&(await req(admin,'/admin/mail')).body.includes('0 / 300'));
check('restore synthetic member consent',(await req(member,prefs+'/subscribe',{confirm:'1'})).status===303);
check('retain reviewed plan for export',(await req(admin,root,{subject:'QA second review',body:'Second preview'})).status===303);
const list=await req(admin,root),id=list.body.match(new RegExp('href="('+root+'/[0-9]+)">QA second review'))?.[1];check('second plan listed',!!id);check('second plan reviewed',(await req(admin,id+'/review',{revision:'0',confirm:'1'})).status===303);
const unsubscribe='/mail/unsubscribe',raw='f'.repeat(64);
check('unsubscribe GET is non-mutating and reveals no identity',(await req(guest,unsubscribe+'?token='+raw)).body.includes('수신 거부 확인')&&(await req(admin,'/admin/mail')).body.includes('1 / 5000'));
check('unsubscribe requires CSRF and same origin',(await req(guest,unsubscribe,{token:raw},{noCsrf:true})).status===403&&(await req(guest,unsubscribe,{token:raw},{origin:'https://invalid.test'})).status===403);
check('unknown unsubscribe token is indistinguishable and changes no subscription',(await req(guest,unsubscribe,{token:raw})).status===200&&(await req(admin,'/admin/mail')).body.includes('1 / 5000'));
check('malformed unsubscribe token rejected',(await req(guest,unsubscribe+'?token=bad')).status===400&&(await req(guest,unsubscribe,{token:'bad'})).status===400);
console.log('Mail announcement planning E2E '+count+' passed');
