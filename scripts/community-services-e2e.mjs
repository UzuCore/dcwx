// Local-only tests for the new community services; never use a live database.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),owner=new Map(),staff=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 return {status:r.status,body:await r.text(),location:r.headers.get('location'),type:r.headers.get('content-type')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');check('service admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
for(const [j,name] of [[owner,'qa_service_owner'],[staff,'qa_service_staff']]){
 await req(j,'/register');check('register '+name,(await req(j,'/register',{username:name,email:name+'@example.invalid',display_name:name,password:'QA-service-test-1234',confirm:'QA-service-test-1234'})).status===303);
}
await req(guest,'/');
const users=await req(admin,'/admin/users?q=qa_service_staff');
const sid=users.body.match(/href="\/admin\/users\/(\d+)"/)?.[1];check('staff fixture found',!!sid);
const hub='/admin/staff/member/'+sid,boardPath='/staff/boards/2';
check('member edit links to consolidated grant management',(await req(admin,'/admin/users/'+sid)).body.includes(hub));
check('consolidated grant management is admin only',(await req(staff,hub)).status===403&&(await req(guest,hub)).status===403);
const initialHub=await req(admin,hub);check('consolidated page renders exact member, group and grant controls',initialHub.status===200&&initialHub.body.includes('qa_service_staff')&&initialHub.body.includes('현재 권한 0개')&&initialHub.body.includes('그룹 접근 허용')&&!initialHub.body.includes('@example.invalid'));
const returnFields={user_id:sid,return_to_member:'1',confirm:'1'};
const menuGrant=await req(admin,'/admin/staff-menus',{...returnFields,menu:'storage'});check('consolidated menu grant returns to exact member',menuGrant.status===303&&menuGrant.location===hub);
check('member overview count and name',(await req(admin,'/admin/staff')).body.includes(hub)&&(await req(admin,hub)).body.includes('현재 권한 1개'));
check('only delegated member can view storage',(await req(staff,'/staff/console/storage')).status===200&&(await req(owner,'/staff/console/storage')).status===403);
check('consolidated revoke returns to member and removes access',(await req(admin,'/admin/staff-menus/revoke',{...returnFields,menu:'storage'})).location===hub&&(await req(staff,'/staff/console/storage')).status===403);
check('consolidated group access grant and revoke use existing policy',(await req(admin,'/admin/group-access/1/grant',returnFields)).location===hub&&(await req(admin,hub)).body.includes('action="/admin/group-access/1/revoke"')&&(await req(admin,'/admin/group-access/1/revoke',returnFields)).location===hub);
check('consolidated board display grant and revoke return to member',(await req(admin,'/admin/staff-board-display',{...returnFields,board_id:'2',permission:'read'})).location===hub&&(await req(staff,'/staff/board-display/2')).status===200&&(await req(admin,'/admin/staff-board-display/revoke',{...returnFields,board_id:'2',permission:'read'})).location===hub);
check('new services protected',(await req(guest,'/account/inquiries')).status===403&&(await req(staff,'/admin/staff')).status===403);
const inquiry=await req(owner,'/account/inquiries',{title:'QA inquiry',question:'QA-inquiry-private-marker'});check('inquiry created',inquiry.status===303&&/^\/account\/inquiries\/\d+$/.test(inquiry.location));
const iid=inquiry.location.split('/').at(-1),staffPath='/staff/inquiries/'+iid;
check('inquiry owner only',(await req(owner,inquiry.location)).body.includes('QA-inquiry-private-marker')&&(await req(staff,inquiry.location)).status===404);
check('unassigned staff denied',(await req(staff,staffPath)).status===404);
check('grant inquiry scope',(await req(admin,'/admin/staff',{user_id:sid,capability:'inquiry',scope_id:'0'})).status===303);
check('assigned staff sees question',(await req(staff,staffPath)).body.includes('QA-inquiry-private-marker'));
check('staff still cannot open admin',(await req(staff,'/admin')).status===403);
check('inquiry answer',(await req(staff,staffPath,{answer:'QA-answer-marker'})).status===303);
check('answer visible once',(await req(owner,inquiry.location)).body.includes('QA-answer-marker')&&(await req(staff,staffPath,{answer:'QA-replace'})).status===409);
check('inquiry followup',(await req(owner,'/account/inquiries',{title:'QA followup',question:'QA-followup',parent_id:iid})).status===303);
check('duplicate followup denied',(await req(owner,'/account/inquiries',{title:'QA duplicate',question:'duplicate',parent_id:iid})).status===409);
check('revoke inquiry scope',(await req(admin,'/admin/staff/revoke',{user_id:sid,capability:'inquiry',scope_id:'0'})).status===303&&(await req(staff,staffPath)).status===404);
check('invalid grant rejected',(await req(admin,'/admin/staff',{user_id:sid,capability:'admin',scope_id:'0'})).status===400);
const post=await req(admin,'/board/free/write',{title:'QA service pin target',body:'QA content'});check('post fixture',post.status===303);
const pid=post.location.split('/').at(-1);
check('grant board scope',(await req(admin,'/admin/staff',{user_id:sid,capability:'board',scope_id:'2'})).status===303);
const staffBoard=await req(staff,'/staff/boards/2');check('board scope page',staffBoard.status===200&&staffBoard.body.includes('QA service pin target'));
check('different board denied',(await req(staff,'/staff/boards/1')).status===403);
check('delegate pin',(await req(staff,'/staff/boards/2/pin',{post_id:pid,revision:'0',pinned:'1'})).status===303);
const pinned=await req(staff,boardPath+'?mode=pinned&q=QA+service+pin+target');check('notice title and pinned filters show the correct post',pinned.status===200&&pinned.body.includes('QA service pin target')&&pinned.body.includes('name="mode" value="pinned"'));
check('notice literal title search and invalid cursor',(await req(staff,boardPath+'?q=%25')).status===200&&!(await req(staff,boardPath+'?q=%25')).body.includes('QA service pin target')&&(await req(staff,boardPath+'?before=-1')).status===400);
const revision=pinned.body.match(/name="revision" value="(\d+)"/)?.[1];check('filtered pin form revision available',!!revision);
const unpin=await req(staff,boardPath+'/pin',{post_id:pid,revision,pinned:'0',mode:'pinned',q:'QA service pin target'});check('pin action keeps filters',unpin.status===303&&unpin.location===boardPath+'?mode=pinned&q=QA+service+pin+target');
check('unpin leaves filtered list',(await req(staff,unpin.location)).status===200&&!(await req(staff,unpin.location)).body.includes('name="post_id" value="'+pid+'"'));
check('stale pin revision denied',(await req(staff,'/staff/boards/2/pin',{post_id:pid,revision:'0',pinned:'0'})).status===409);
check('board grant revoked',(await req(admin,'/admin/staff/revoke',{user_id:sid,capability:'board',scope_id:'2'})).status===303&&(await req(staff,'/staff/boards/2')).status===403);
check('poll draft create',(await req(admin,'/admin/polls',{title:'QA poll service',options:'Alpha\nBeta',min_level:'1',days:'7'})).status===303);
const pollList=await req(admin,'/admin/polls'),pollId=pollList.body.match(/action="\/admin\/polls\/(\d+)"/)?.[1];check('poll id',!!pollId);
check('consolidated poll grant and revoke use exact item',(await req(admin,'/admin/staff-items',{...returnFields,kind:'poll',item_id:pollId,permission:'write'})).location===hub&&(await req(admin,hub)).body.includes('QA poll service')&&(await req(admin,'/admin/staff-items/revoke',{...returnFields,kind:'poll',item_id:pollId,permission:'write'})).location===hub);
const poll='/polls/'+pollId;
check('draft hidden',(await req(owner,poll)).status===404);
check('poll publish',(await req(admin,'/admin/polls/'+pollId,{enabled:'1'})).status===303);
check('published poll available',(await req(owner,poll)).body.includes('Alpha')&&(await req(guest,poll)).status===404);
check('vote',(await req(owner,poll+'/vote',{choice:'0'})).status===303);
check('duplicate vote denied',(await req(owner,poll+'/vote',{choice:'1'})).status===409);
check('invalid choice denied',(await req(staff,poll+'/vote',{choice:'5'})).status===403);
check('poll visibility can be revoked',(await req(admin,'/admin/polls/'+pollId,{enabled:'0'})).status===303&&(await req(owner,poll)).status===404);
const policy={body_min:'1',body_max:'20000',write_template:'',edit_comment_limit:'0',delete_comment_limit:'0',search_enabled:'1',gallery_preview:'0'};
check('policy form',(await req(admin,'/admin/board-policy/2')).body.includes('name="body_min"'));
check('invalid policy denied',(await req(admin,'/admin/board-policy/2',{...policy,body_min:'999',body_max:'10'})).status===400);
check('board policy batch all-or-none',(await req(admin,'/admin/board-policy/batch',{...policy,confirm:'1',board_2:'1',board_999999:'1'})).status===409);
check('board policy batch success',(await req(admin,'/admin/board-policy/batch',{...policy,confirm:'1',board_1:'1',board_2:'1'})).status===303);
const csv=await req(admin,'/admin/members-export',{before:''});check('member csv bounded non-secret fields',csv.status===200&&csv.type.includes('text/csv')&&csv.body.includes('qa_service_staff')&&!csv.body.includes('@example.invalid')&&!csv.body.includes('QA-service-test-1234'));
check('reset activation denied without mail',(await req(admin,'/admin/password-reset',{enabled:'1'})).status===400);
check('view settings save',(await req(admin,'/admin/views',{enabled:'1',downloads:'1'})).status===303);
const viewedList='/board/free?mode=title&q='+encodeURIComponent('QA service pin target');
const viewCount=async()=> (await req(guest,viewedList)).body.match(/class="board-view-count"[^>]*><span class="board-view-label">조회 <\/span>([\d,]+|—)<\/span>/)?.[1];
const firstViews=await req(guest,viewedList);
check('list view count column and sorting enabled',firstViews.body.includes('scope="col">조회수</th>')&&firstViews.body.includes('sort=views'));
check('unvisited post shows zero',await viewCount()==='0');
check('public detail visit succeeds',(await req(guest,post.location)).status===200);
let counted;
for(let i=0;i<30;i++){counted=await viewCount();if(counted==='1')break;await new Promise(resolve=>setTimeout(resolve,100))}
check('list reflects actual visit',counted==='1');
await req(guest,post.location);await new Promise(resolve=>setTimeout(resolve,150));
check('repeat visit within cookie window not double counted',await viewCount()==='1');
check('view ranking remains available',(await req(guest,viewedList+'&sort=views')).status===200);
check('views disable',(await req(admin,'/admin/views',{enabled:'0',downloads:'0'})).status===303);
check('disabled view count not misrepresented as zero',await viewCount()==='—');
console.log('Community services E2E '+count+' passed');
