// Isolated localhost test: only synthetic FAQ and poll records.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),writer=new Map(),reader=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
for(const [j,account,password] of [[admin,creds.username,creds.password],[writer,'qa_service_staff','QA-service-test-1234'],[reader,'qa_service_owner','QA-service-test-1234']]){
 await req(j,'/login');check('item fixture login',(await req(j,'/login',{account,password})).status===303);
}
await req(guest,'/');
const memberId=async name=>(await req(admin,'/admin/users?q='+name)).body.match(/href="\/admin\/users\/(\d+)"/)?.[1];
const wid=await memberId('qa_service_staff'),rid=await memberId('qa_service_owner');check('separate members found',!!wid&&!!rid&&wid!==rid);
const content='/admin/site-content',grantRoot='/admin/staff-items',staff='/staff/items';
const faq=(slug,title,body,extra={})=>({slug,title,body,enabled:'1',min_level:'0',sort_order:'0',starts_at:'',ends_at:'',href:'',...extra});
const rowId=(body,marker,pattern)=>body.split('<tr').find(row=>row.includes(marker))?.match(pattern)?.[1];
check('staff items initially denied',(await req(writer,staff)).status===403&&(await req(guest,staff)).status===403);
check('admin grant list protected',(await req(writer,grantRoot)).status===403);
check('site content enabled',(await req(admin,content+'/switch',{enabled:'1'})).status===303);
for(const f of [
 faq('qa-delegate-one','QA Delegate FAQ One','Original FAQ answer'),
 faq('qa-delegate-two','QA Delegate FAQ Two','Separate FAQ answer'),
 faq('qa-delegate-restricted','QA Delegate restricted','Restricted answer',{min_level:'3'}),
 faq('qa-delegate-hidden','QA Delegate hidden','Hidden answer',{enabled:'0'})
])check('synthetic FAQ created',(await req(admin,content+'/faq',f)).status===303);
const faqPage=(await req(admin,content+'/faq')).body;
const fid=slug=>rowId(faqPage,slug,/href="\/admin\/site-content\/faq\/(\d+)"/);
const one=fid('qa-delegate-one'),two=fid('qa-delegate-two'),restricted=fid('qa-delegate-restricted'),hidden=fid('qa-delegate-hidden');
check('FAQ identifiers found',!!one&&!!two&&!!restricted&&!!hidden);
const payload=(user,kind,id,permission)=>({user_id:user,kind,item_id:id,permission,confirm:'1'});
const grant=(user,kind,id,permission,opts={})=>req(admin,grantRoot,payload(user,kind,id,permission),opts);
const revoke=(user,kind,id,permission)=>req(admin,grantRoot+'/revoke',payload(user,kind,id,permission));
const faqOne=staff+'/faq/'+one,faqTwo=staff+'/faq/'+two,rev=p=>p.body.match(/name="revision" value="(\d+)"/)?.[1];
check('nonadmin grant denied',(await req(writer,grantRoot,payload(wid,'faq',one,'write'))).status===403);
check('grant requires confirmation',(await req(admin,grantRoot,{...payload(wid,'faq',one,'write'),confirm:''})).status===400);
check('grant CSRF and origin enforced',(await grant(wid,'faq',one,'write',{noCsrf:true})).status===403&&(await grant(wid,'faq',one,'write',{origin:'https://example.invalid'})).status===403);
check('no permanent delete capability',(await grant(wid,'faq',one,'delete')).status===400);
check('restricted and hidden FAQ grants denied',(await grant(wid,'faq',restricted,'read')).status===409&&(await grant(wid,'faq',hidden,'write')).status===409);
check('grant exact write and read separately',(await grant(wid,'faq',one,'write')).status===303&&(await grant(rid,'faq',one,'read')).status===303);
check('duplicate grant rejected',(await grant(wid,'faq',one,'write')).status===409);
check('staff landing exposes assigned item workspace',(await req(writer,'/staff')).body.includes('/staff/items'));
check('assigned scope only',(await req(writer,staff)).body.includes(faqOne)&&!(await req(writer,staff)).body.includes(faqTwo)&&(await req(writer,faqTwo)).status===403);
let p=await req(writer,faqOne);const r1=rev(p);check('write form and revision',p.status===200&&!!r1&&p.body.includes('Original FAQ answer'));
p=await req(reader,faqOne);check('read-only no edit controls',p.status===200&&p.body.includes('Original FAQ answer')&&!p.body.includes(faqOne+'/write'));
check('read cannot write',(await req(reader,faqOne+'/write',{revision:r1,title:'No',body:'No'})).status===409);
check('write does not imply hide',(await req(writer,faqOne+'/hide',{revision:r1,confirm:'1'})).status===409);
check('unassigned item cannot be edited',(await req(writer,faqTwo+'/write',{revision:'1',title:'No',body:'No'})).status===409);
check('write CSRF and cross origin denied',(await req(writer,faqOne+'/write',{revision:r1,title:'No',body:'No'},{noCsrf:true})).status===403&&(await req(writer,faqOne+'/write',{revision:r1,title:'No',body:'No'},{origin:'https://example.invalid'})).status===403);
check('FAQ text bounds enforced',(await req(writer,faqOne+'/write',{revision:r1,title:'No',body:'x'.repeat(8001)})).status===400);
check('FAQ update succeeds with no policy widening',(await req(writer,faqOne+'/write',{revision:r1,title:'QA Delegate edited',body:'Literal <script>demo</script>',min_level:'10',enabled:'0',href:'/board/free'})).status===303);
const publicFAQ=await req(guest,'/faq');check('public edited text escaped and remains public',publicFAQ.body.includes('QA Delegate edited')&&publicFAQ.body.includes('&lt;script&gt;demo&lt;/script&gt;')&&!publicFAQ.body.includes('<script>demo</script>'));
check('stale edit rejected',(await req(writer,faqOne+'/write',{revision:r1,title:'Stale',body:'No'})).status===409);
check('grant exact hide',(await grant(rid,'faq',one,'hide')).status===303);
const r2=rev(await req(reader,faqOne));check('hide confirmation required',(await req(reader,faqOne+'/hide',{revision:r2})).status===400);
check('hide preserves text and stops delegate access',(await req(reader,faqOne+'/hide',{revision:r2,confirm:'1'})).status===303&&!(await req(guest,'/faq')).body.includes('QA Delegate edited')&&(await req(writer,faqOne)).status===403);
check('hidden record retained in admin',(await req(admin,content+'/faq/'+one)).body.includes('QA Delegate edited'));
check('cannot edit or republish hidden FAQ',(await req(writer,faqOne+'/write',{revision:String(Number(r2)+1),title:'No',body:'No'})).status===409);
check('grant second FAQ write',(await grant(wid,'faq',two,'write')).status===303);
const t2=rev(await req(writer,faqTwo));check('global site content disable blocks writes',(await req(admin,content+'/switch',{enabled:'0'})).status===303&&(await req(writer,faqTwo)).status===403&&(await req(writer,faqTwo+'/write',{revision:t2,title:'No',body:'No'})).status===409);
check('restore global site content',(await req(admin,content+'/switch',{enabled:'1'})).status===303);
check('revoke write invalidates open form',(await revoke(wid,'faq',two,'write')).status===303&&(await req(writer,faqTwo+'/write',{revision:t2,title:'No',body:'No'})).status===409);
check('separate FAQ preserved',(await req(guest,'/faq')).body.includes('Separate FAQ answer'));
const polls='/admin/polls';
for(const [title,reward,level] of [['QA Delegate approved poll','0','1'],['QA Delegate unrelated poll','0','1'],['QA Delegate rewarded poll','5','1'],['QA Delegate restricted poll','0','3']]){
 check('synthetic poll created',(await req(admin,polls,{title,options:'Option A\nOption B',min_level:level,days:'7',reward_points:reward})).status===303);
}
const pollPage=(await req(admin,polls)).body,pid=title=>rowId(pollPage,title,/action="\/admin\/polls\/(\d+)"/);
const poll=pid('QA Delegate approved poll'),other=pid('QA Delegate unrelated poll'),reward=pid('QA Delegate rewarded poll'),level=pid('QA Delegate restricted poll');
check('poll identifiers found',!!poll&&!!other&&!!reward&&!!level);
const pollPath=staff+'/poll/'+poll,otherPath=staff+'/poll/'+other;
check('rewarded and restricted polls not delegable',(await grant(wid,'poll',reward,'write')).status===409&&(await grant(wid,'poll',level,'write')).status===409);
check('hidden draft read/hide not newly grantable',(await grant(rid,'poll',poll,'read')).status===409&&(await grant(rid,'poll',poll,'hide')).status===409);
check('grant approved draft publication',(await grant(wid,'poll',poll,'write')).status===303);
const before=await req(writer,pollPath),v0=rev(before);check('only designated draft shown',before.status===200&&v0==='0'&&before.body.includes('Option A')&&(await req(writer,otherPath)).status===403);
check('publication confirmation required',(await req(writer,pollPath+'/write',{revision:v0})).status===400);
check('unassigned poll publication denied',(await req(writer,otherPath+'/write',{revision:'0',confirm:'1'})).status===409);
check('other member cannot publish',(await req(reader,pollPath+'/write',{revision:v0,confirm:'1'})).status===409);
check('publish exact poll',(await req(writer,pollPath+'/write',{revision:v0,confirm:'1',reward_points:'1000',options:'Tampered'})).status===303&&(await req(reader,'/polls/'+poll)).status===200);
check('unrelated poll remains hidden',(await req(reader,'/polls/'+other)).status===404);
check('published options retained',(await req(reader,'/polls/'+poll)).body.includes('Option A')&&!(await req(reader,'/polls/'+poll)).body.includes('Tampered'));
check('vote in published poll',(await req(reader,'/polls/'+poll+'/vote',{choice:'0'})).status===303);
check('grant read and hide of published poll',(await grant(rid,'poll',poll,'read')).status===303&&(await grant(rid,'poll',poll,'hide')).status===303);
const v1=rev(await req(reader,pollPath));check('visibility revision advanced',v1==='1');
check('publisher has no hide permission',(await req(writer,pollPath+'/hide',{revision:v1,confirm:'1'})).status===409);
check('hide exact poll',(await req(reader,pollPath+'/hide',{revision:v1,confirm:'1'})).status===303&&(await req(reader,'/polls/'+poll)).status===404&&(await req(reader,pollPath)).status===403);
check('stale publish rejected',(await req(writer,pollPath+'/write',{revision:v0,confirm:'1'})).status===409);
const v2=rev(await req(writer,pollPath));check('publisher retains approved scope',v2==='2');
check('admin visibility changes invalidate stale form',(await req(admin,polls+'/'+poll,{enabled:'1'})).status===303&&(await req(admin,polls+'/'+poll,{enabled:'0'})).status===303&&(await req(writer,pollPath+'/write',{revision:v2,confirm:'1'})).status===409);
const v4=rev(await req(writer,pollPath));check('republish current version',v4==='4'&&(await req(writer,pollPath+'/write',{revision:v4,confirm:'1'})).status===303);
check('vote record retained',(await req(reader,'/polls/'+poll+'/vote',{choice:'1'})).status===409);
check('writer cannot access admin polls or site content',(await req(writer,polls)).status===403&&(await req(writer,content)).status===403);
check('revoke publish permission',(await revoke(wid,'poll',poll,'write')).status===303&&(await req(writer,pollPath)).status===403);
check('independent reader scope preserved',(await req(reader,pollPath)).status===200);
check('leave nonempty read fixture for backup',(await grant(rid,'faq',two,'read')).status===303);
console.log('Staff item permissions E2E '+count+' passed');
