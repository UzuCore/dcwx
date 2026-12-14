// Isolated local integration: authorization, opt-in, timestamp cookie dedup and the admin views.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const base='http://127.0.0.1:8794',admin=new Map(),guest=new Map(),member=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base,...opts.headers};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),cache:r.headers.get('cache-control')};
}
async function login(j,account,password){await req(j,'/login');return req(j,'/login',{account,password});}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
check('stats QA administrator login',(await login(admin,creds.username,creds.password)).status===303);
check('stats QA member login',(await login(member,'qa_access_reader','QA-access-test-1234')).status===303);
for(const path of ['/admin/stats','/admin/backup','/account/online']){
 check('guest denied '+path,(await req(guest,path)).status===403);
 check('member denied '+path,(await req(member,path)).status===403);
}
const account=await req(admin,'/account');
check('admin account dropdown and my page both link to online activity',account.status===200&&(account.body.match(/href="\/account\/online"/g)||[]).length===2);
check('member account menus hide online activity',!(await req(member,'/account')).body.includes('href="/account/online"'));
const offline=await req(admin,'/account/online');
check('admin online activity respects disabled collection and private cache',offline.status===200&&offline.cache?.includes('no-store')&&offline.body.includes('방문 집계가 중지되어'));
check('disabled visits have no additional cookie',(await req(guest,'/')).status===200&&!guest.has('cb_visit_bucket'));
check('stats toggle invalid value',(await req(admin,'/admin/stats',{enabled:'bad'})).status===400);
check('stats toggle CSRF',(await req(admin,'/admin/stats',{enabled:'1'},{noCsrf:true})).status===403);
check('stats toggle cross-origin',(await req(admin,'/admin/stats',{enabled:'1'},{origin:'https://example.invalid'})).status===403);
check('member toggle forbidden',(await req(member,'/admin/stats',{enabled:'1'})).status===403);
const initial=await req(admin,'/admin/stats');
check('stats admin view no-store',initial.status===200&&initial.cache?.includes('no-store')&&initial.body.includes('집계 중지'));
check('enable visits',(await req(admin,'/admin/stats',{enabled:'1'})).status===303);
try{
 const pref=new Map();
 check('prefetch not counted',(await req(pref,'/',undefined,{headers:{'Sec-Purpose':'prefetch','CF-Connecting-IP':'192.0.2.200'}})).status===200&&!pref.has('cb_visit_bucket')&&!pref.has('cb_presence'));
 check('health not counted',(await req(pref,'/health')).status===200&&!pref.has('cb_visit_bucket'));
 check('guest visit cookie',(await req(guest,'/',undefined,{headers:{'CF-Connecting-IP':'192.0.2.10'}})).status===200&&/^\d+$/.test(guest.get('cb_visit_bucket')||''));
 const bucket=guest.get('cb_visit_bucket');
 check('dedup within bucket',(await req(guest,'/board/free',undefined,{headers:{'CF-Connecting-IP':'192.0.2.10'}})).status===200&&guest.get('cb_visit_bucket')===bucket);
 check('member visit cookie',(await req(member,'/',undefined,{headers:{'CF-Connecting-IP':'2001:db8::10'}})).status===200&&/^\d+$/.test(member.get('cb_visit_bucket')||''));
 let data='';
 for(let i=0;i<12;i++){
  data=(await req(admin,'/admin/stats?days=30')).body;
  if(data.includes('오늘 첫 방문 브라우저(근사)<strong>2</strong>'))break;
  await delay(150);
 }
 check('observed two first visits',data.includes('오늘 첫 방문 브라우저(근사)<strong>2</strong>'));
 check('observed member and guest activity',data.includes('최근 비회원 / 회원 활동<strong>1 / 1</strong>'));
 const activityBucket=()=>String(Math.floor(Date.now()/300000)*300);
 const beforeBucket=activityBucket(),online=await req(admin,'/account/online'),publicOnline=await req(guest,'/online');
 const metrics=html=>['현재 5분 구간 활동','비회원 활동','회원 활동'].map(label=>html.match(new RegExp('>'+label+'<strong>(\\d+)</strong>'))?.[1]);
 const counts=metrics(online.body);
 check('admin online activity reuses public aggregate and keeps my page navigation',online.status===200&&publicOnline.status===200&&online.cache?.includes('no-store')&&online.body.includes('class="member-navigation"')&&counts.every(v=>v!==undefined)&&Number(counts[0])===Number(counts[1])+Number(counts[2]));
 if(beforeBucket===activityBucket()){
  assert.deepEqual(counts,metrics(publicOnline.body));
  const guests=Number(guest.get('cb_visit_bucket')===beforeBucket),members=Number(member.get('cb_visit_bucket')===beforeBucket);
  assert.deepEqual(counts,[guests+members,guests,members].map(String));
 }
 check('public online page never shows private presence table',!publicOnline.body.includes('id="online-presence-title"')&&!publicOnline.body.includes('192.0.2.10')&&!publicOnline.body.includes('2001:db8::10'));
 const memberPage=await req(member,'/search?q=qa-private-query-marker',undefined,{headers:{'CF-Connecting-IP':'2001:db8::10'}});
 check('member presence cookie stored for page change',memberPage.status===200&&/^\d+\.[a-f0-9]{64}$/.test(member.get('cb_presence')||''));
 await req(guest,'/board/free',undefined,{headers:{'CF-Connecting-IP':'192.0.2.10'}});
 let presence='';
 for(let i=0;i<12;i++){
  presence=(await req(admin,'/account/online')).body;
  if(presence.includes('<td>/search</td>')&&presence.includes('<td>/board/free</td>'))break;
  await delay(150);
 }
 check('admin list displays recorded member and guest pages and IP column',presence.includes('id="online-presence-title"')&&presence.includes('<th>IP 주소</th>')&&presence.includes('<td>/search</td>')&&presence.includes('<td>/board/free</td>')&&presence.includes('<td>비회원</td>')&&presence.includes('<td>qa_access_reader</td>')&&!presence.includes('qa-private-query-marker')&&!presence.includes('192.0.2.200'));
 check('30 day and board activity view',data.includes('게시판별 생성 기록')&&data.includes('가입'));
 check('toggle audited',(await req(admin,'/admin/audit?action=stats.toggle')).body.includes('stats.toggle'));
}finally{check('disable visits',(await req(admin,'/admin/stats',{enabled:'0'})).status===303);}
const stopped=new Map();check('disabled again does not collect',(await req(stopped,'/')).status===200&&!stopped.has('cb_visit_bucket'));
check('disabled presence list unavailable and no tracking cookie',!(await req(admin,'/account/online')).body.includes('id="online-presence-title"')&&!stopped.has('cb_presence'));
const backup=await req(admin,'/admin/backup');
check('backup view has maintenance and recovery status',backup.status===200&&backup.cache?.includes('no-store')&&backup.body.includes('D1 자동 시점 복구')&&backup.body.includes('자동 정리 마지막 성공')&&backup.body.includes('pnpm backup:verify'));
check('web restore endpoint absent',(await req(admin,'/admin/backup/restore',{enabled:'1'})).status===404);
console.log('Stats E2E '+count+' passed');
