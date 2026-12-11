// Local-only extension of the community services regression suite.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');check('extension admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
await req(member,'/login');check('extension member login',(await req(member,'/login',{account:'qa_service_owner',password:'QA-service-test-1234'})).status===303);
await req(guest,'/');
const root='/admin/site-content',record=(slug,title,href,extra={})=>({slug,title,href,body:'',enabled:'1',min_level:'0',sort_order:'1',starts_at:'',ends_at:'',...extra});
const findMenu=async slug=>{const r=await req(admin,root+'/menu');return r.body.match(new RegExp(slug+'</td>.*?/admin/site-content/menu/(\\d+)"'))?.[1];};
check('root menu create',(await req(admin,root+'/menu',record('qa-nested-parent','QA nested parent','/faq'))).status===303);
const parent=await findMenu('qa-nested-parent');check('parent menu found',!!parent);
check('child menu create',(await req(admin,root+'/menu',record('qa-nested-child','QA nested child','/search',{parent_id:parent}))).status===303);
const child=await findMenu('qa-nested-child');check('child menu found',!!child);
check('third level rejected',(await req(admin,root+'/menu',record('qa-grandchild','QA nested grandchild','/faq',{parent_id:child}))).status===409);
let home=await req(guest,'/');
check('nested navigation rendered',home.body.includes('class="menu-branches"')&&home.body.includes('QA nested child'));
const editParent=await req(admin,root+'/menu/'+parent);
const revision=editParent.body.match(/name="revision" value="(\d+)"/)?.[1];check('parent edit revision',!!revision);
check('parent hiding hides descendants',(await req(admin,root+'/menu/'+parent,record('qa-nested-parent','QA nested parent','/faq',{enabled:'0',revision,parent_id:'0'}))).status===303&&!(await req(guest,'/')).body.includes('QA nested child'));
const parentPage=await req(admin,root+'/menu/'+parent),rev2=parentPage.body.match(/name="revision" value="(\d+)"/)?.[1];
check('parent visible again',(await req(admin,root+'/menu/'+parent,record('qa-nested-parent','QA nested parent','/faq',{revision:rev2,parent_id:'0'}))).status===303);
for(let i=1;i<=3;i++)check('create extra popup '+i,(await req(admin,root+'/popup',record('qa-extra-popup-'+i,'QA extra popup '+i,'',{body:'Additional QA notice',sort_order:String(i)}))).status===303);
home=await req(guest,'/');
check('popup cap and single script',(home.body.match(/<dialog class="site-popup"/g)||[]).length===3&&(home.body.match(/src="\/site-popup\.js\?v=2"/g)||[]).length===1);
const policy={body_min:'1',body_max:'20000',write_template:'',edit_comment_limit:'0',delete_comment_limit:'0',search_enabled:'1',gallery_preview:'0',reply_enabled:'1',extra_label_1:'Source',extra_label_2:'Edition'};
check('reply and extra policy enabled',(await req(admin,'/admin/board-policy/2',policy)).status===303);
let write=await req(member,'/board/free/write');
check('configured extra fields appear',write.body.includes('name="extra_schema_1" value="Source"')&&write.body.includes('name="extra_value_2"'));
const p=await req(member,'/board/free/write',{title:'QA reply root',body:'root body',extra_schema_1:'Source',extra_schema_2:'Edition',extra_value_1:'<b>Literal</b>',extra_value_2:'1'});
check('metadata post created',p.status===303);const pid=p.location.split('/').at(-1);
check('metadata escapes literal HTML',(await req(guest,p.location)).body.includes('&lt;b&gt;Literal&lt;/b&gt;'));
const replyForm=await req(member,'/board/free/write?reply_to='+pid);
check('reply form references root',replyForm.status===200&&replyForm.body.includes('name="reply_to" value="'+pid+'"'));
check('private reply request rejected',(await req(member,'/board/free/write',{title:'Private reply',body:'body',reply_to:pid,secret:'1'})).status===400);
const reply=await req(member,'/board/free/write',{title:'QA direct reply',body:'reply body',reply_to:pid});
check('direct reply created',reply.status===303);
check('root lists direct reply',(await req(guest,p.location)).body.includes('href="'+reply.location+'"'));
check('reply links root',(await req(guest,reply.location)).body.includes('href="'+p.location+'"'));
check('deeper reply rejected',(await req(member,'/board/free/write?reply_to='+reply.location.split('/').at(-1))).status===403);
check('change labels',(await req(admin,'/admin/board-policy/2',{...policy,extra_label_1:'New source'})).status===303);
check('stale field schema rejected',(await req(member,'/board/free/write',{title:'Stale',body:'body',extra_schema_1:'Source',extra_schema_2:'Edition',extra_value_1:'value'})).status===409);
check('old metadata label retained',(await req(member,p.location+'/edit')).body.includes('Source'));
check('old metadata edit',(await req(member,p.location+'/edit',{title:'QA reply root',body:'root body',extra_value_1:'Updated source',extra_value_2:'2'})).status===303&&(await req(guest,p.location)).body.includes('Updated source'));
check('delete root only',(await req(member,p.location+'/delete',{})).status===303);
const childView=await req(guest,reply.location);check('deleted parent relationship hidden, child retained',childView.status===200&&!childView.body.includes('href="'+p.location+'"'));
check('disable new policy',(await req(admin,'/admin/board-policy/2',{...policy,reply_enabled:'0',extra_label_1:'',extra_label_2:''})).status===303);
const settings={site_name:'CloudBoard',site_description:'QA',registration:'1',default_member_level:'2',points_enabled:'1',signup_points:'0'};
check('enable points',(await req(admin,'/admin/settings',settings)).status===303);
check('reward poll created',(await req(admin,'/admin/polls',{title:'QA reward poll',options:'Alpha\nBeta',min_level:'1',days:'7',reward_points:'50'})).status===303);
const pollId=(await req(admin,'/admin/polls')).body.match(/action="\/admin\/polls\/(\d+)"/)?.[1];check('reward poll identified',!!pollId);
check('reward poll published',(await req(admin,'/admin/polls/'+pollId,{enabled:'1'})).status===303);
check('reward advertised',(await req(member,'/polls/'+pollId)).body.includes('50 P'));
check('reward vote',(await req(member,'/polls/'+pollId+'/vote',{choice:'0'})).status===303);
check('reward duplicate denied',(await req(member,'/polls/'+pollId+'/vote',{choice:'1'})).status===409);
const points=(await req(member,'/account/points')).body;
check('exactly one reward ledger record',(points.match(new RegExp('설문 참여 #'+pollId+'(?=<)','g'))||[]).length===1&&points.includes('+50 P'));
check('disable points',(await req(admin,'/admin/settings',{...settings,points_enabled:'0'})).status===303);
check('dashboard report queue link',(await req(admin,'/admin')).body.includes('href="/admin/reports?state=open">미처리 신고'));
console.log('Menu/replies/rewards E2E '+count+' passed');
