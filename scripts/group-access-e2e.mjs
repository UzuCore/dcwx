// Local-only tests for group allowlists and per-menu read-only delegation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {profilePhoto,photoSource} from '../tests/fixtures/profile-photo.mjs';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),other=new Map(),guest=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;
 if(opts.raw){body=opts.raw;Object.assign(headers,{'Content-Type':'application/octet-stream','X-CB-CSRF':j.get('cb_csrf')||'','X-CB-File-Name':'qa.webp','X-CB-File-Size':String(body.byteLength),'X-CB-Inline-Image':'1'});}
 else if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 const bytes=Buffer.from(await r.arrayBuffer());return {status:r.status,body:bytes.toString('utf8'),bytes,location:r.headers.get('location')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
for(const [j,account,password] of [[admin,creds.username,creds.password],[member,'qa_service_owner','QA-service-test-1234'],[other,'qa_service_staff','QA-service-test-1234']]){
 await req(j,'/login');check('local group fixture login',(await req(j,'/login',{account,password})).status===303);
}
await req(guest,'/');
const memberId=async name=>(await req(admin,'/admin/users?q='+name)).body.match(/href="\/admin\/users\/(\d+)"/)?.[1];
const mid=await memberId('qa_service_owner'),oid=await memberId('qa_service_staff');check('fixture members identified',!!mid&&!!oid&&mid!==oid);
check('group access admin only',(await req(other,'/admin/group-access')).status===403);
check('create group',(await req(admin,'/admin/groups',{name:'QA Restricted Group',sort_order:'0'})).status===303);
const gid=(await req(admin,'/admin/groups')).body.match(/QA Restricted Group<\/td>.*?\/admin\/group-access\/(\d+)"/)?.[1];check('group identified',!!gid);
const group='/admin/group-access/'+gid;
const vals={slug:'qa-gated',group_id:gid,name:'QA Gated Board',skin:'gallery',page_size:'20',sort_order:'0',list_level:'0',read_level:'0',write_level:'2',comment_level:'2',download_level:'0',enabled:'1',read_cost:'0',download_cost:'0',upload_count:'10',upload_bytes:'20000000',upload_level:'2'};
check('create board',(await req(admin,'/admin/boards',vals)).status===303);
const bid=(await req(admin,'/admin/boards')).body.match(/qa-gated<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1];check('board identified',!!bid);
const policy={body_min:'1',body_max:'20000',write_template:'',edit_comment_limit:'0',delete_comment_limit:'0',search_enabled:'1',gallery_preview:'1',reply_enabled:'1',extra_label_1:'',extra_label_2:''};
check('enable gallery policy',(await req(admin,'/admin/board-policy/'+bid,policy)).status===303);
const marker='QARestrictedGroupUniqueMarker',created=await req(member,'/board/qa-gated/write',{title:marker,body:'QA isolated group body'});
check('original public post',(created.status===303));const post=created.location,pid=post.split('/').at(-1);
check('public direct post before restriction',(await req(guest,post)).body.includes(marker));
check('scrap before restriction',(await req(other,post+'/scrap',{action:'add'})).status===303&&(await req(other,'/account/scraps')).body.includes(marker));
check('comment before restriction',(await req(other,post+'/comment',{body:'QA group comment'})).status===303);
const page=await req(other,post),cid=page.body.match(/id="comment-(\d+)"/)?.[1];check('comment fixture found',!!cid);
check('nested comment denied before restriction',(await req(member,post+'/comment',{body:'QA group reply',parent_id:cid})).status===400);
const raw=Buffer.from(photoSource,'base64'),file=await req(member,post+'/attachments',undefined,{raw});check('original upload before restriction',file.status===201);
const a=JSON.parse(file.body),thumb='/thumbnail/'+pid+'/'+a.id;
check('thumbnail fixture',(await req(member,post+'/attachments/'+a.id+'/thumbnail',{thumbnail:profilePhoto})).status===201&&(await req(guest,thumb)).status===200);
check('staff group pin grant',(await req(admin,'/admin/staff',{user_id:oid,capability:'group',scope_id:gid})).status===303&&(await req(other,'/staff/boards/'+bid)).status===200);
check('group mode confirmation required',(await req(admin,group,{previous:'0',members_only:'1'})).status===400);
check('group mode change',(await req(admin,group,{previous:'0',members_only:'1',confirm:'1'})).status===303);
check('stale group update denied',(await req(admin,group,{previous:'0',members_only:'0',confirm:'1'})).status===409);
check('restricted guest board and post',(await req(guest,'/board/qa-gated')).status===403&&(await req(guest,post)).status===403);
check('original author denied until allowlisted',(await req(member,post)).status===403);
check('restricted group absent from guest nav and home',(await req(guest,'/')).body.indexOf('QA Restricted Group')<0&&!(await req(guest,'/')).body.includes(marker));
check('nonmember search hides title and body',(await req(other,'/search?q='+marker)).body.indexOf(marker+'</a>')<0);
check('latest comments hides restricted title',!(await req(other,'/latest-comments')).body.includes(marker));
check('scrap hides title without deletion',!(await req(other,'/account/scraps')).body.includes(marker));
check('notifications hide restricted title',!(await req(other,'/account/notifications')).body.includes(marker));
check('direct image and original download denied',(await req(other,a.location)).status===404&&(await req(other,post+'/attachments/'+a.id)).status===403);
check('public thumbnail denied',(await req(guest,thumb)).status===404);
check('staff board grant does not override group membership',(await req(other,'/staff/boards/'+bid)).status===403);
check('unauthorized group write denied',(await req(other,'/board/qa-gated/write',{title:'no',body:'no'})).status===403);
check('unauthorized membership change denied',(await req(other,group+'/grant',{user_id:oid})).status===403);
check('allowlist CSRF protected',(await req(admin,group+'/grant',{user_id:mid},{noCsrf:true})).status===403);
check('grant active member',(await req(admin,group+'/grant',{user_id:mid})).status===303);
check('allowed member board/post',(await req(member,'/board/qa-gated')).status===200&&(await req(member,post)).body.includes(marker));
check('allowed member search',(await req(member,'/search?q='+marker)).body.includes('href="'+post+'"'));
check('allowed member original media',(await req(member,a.location)).bytes.equals(raw));
check('public feed still omits restricted group content',!(await req(member,'/')).body.includes(marker));
check('post reply form disabled even for allowed member',(await req(member,'/board/qa-gated/write?reply_to='+pid)).status===403);
check('no derivative even for allowed member',(await req(member,thumb)).status===404);
check('grant revoked',(await req(admin,group+'/revoke',{user_id:mid})).status===303&&(await req(member,post)).status===403&&(await req(member,a.location)).status===404);
check('admin maintains access',(await req(admin,post)).body.includes(marker));
check('restore existing open policy explicitly',(await req(admin,group,{previous:'1',members_only:'0',confirm:'1'})).status===303);
check('scrap preserved after restore',(await req(other,'/account/scraps')).body.includes(marker));
check('thumbnail retained after restore',(await req(guest,thumb)).status===200);
check('delete test attachment',(await req(member,post+'/attachments/'+a.id+'/delete',{})).status===303&&(await req(guest,thumb)).status===404);
check('revoke test group staff grant',(await req(admin,'/admin/staff/revoke',{user_id:oid,capability:'group',scope_id:gid})).status===303);
check('staff console initially denied',(await req(other,'/staff/console')).status===403);
check('menu management admin only',(await req(other,'/admin/staff-menus')).status===403);
check('invalid menu denied',(await req(admin,'/admin/staff-menus',{user_id:oid,menu:'admin'})).status===400);
check('grant storage read only',(await req(admin,'/admin/staff-menus',{user_id:oid,menu:'storage'})).status===303);
check('staff menu accessible and isolated',(await req(other,'/staff')).body.includes('/staff/console')&&(await req(other,'/staff/console')).body.includes('/staff/console/storage')&&(await req(other,'/staff/console/storage')).status===200&&(await req(other,'/staff/console/stats')).status===403);
check('admin routes remain denied',(await req(other,'/admin/storage')).status===403&&(await req(other,'/admin')).status===403);
check('grant second menu',(await req(admin,'/admin/staff-menus',{user_id:oid,menu:'stats'})).status===303&&(await req(other,'/staff/console/stats')).status===200);
check('revoke only storage',(await req(admin,'/admin/staff-menus/revoke',{user_id:oid,menu:'storage'})).status===303&&(await req(other,'/staff/console/storage')).status===403&&(await req(other,'/staff/console/stats')).status===200);
check('revoke last menu',(await req(admin,'/admin/staff-menus/revoke',{user_id:oid,menu:'stats'})).status===303&&(await req(other,'/staff/console')).status===403);
console.log('Group/staff menus E2E '+count+' passed');
