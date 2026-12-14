// Isolated localhost QA: delegated display settings on synthetic public boards only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794',admin=new Map(),writer=new Map(),reader=new Map(),guest=new Map();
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
for(const [j,account,password] of [[admin,creds.username,creds.password],[writer,'qa_service_owner','QA-service-test-1234'],[reader,'qa_service_staff','QA-service-test-1234']]){
 await req(j,'/login');check('display fixture login',(await req(j,'/login',{account,password})).status===303);
}
await req(guest,'/');
const adminPath='/admin/staff-board-display',staffPath='/staff/board-display';
const memberId=async name=>(await req(admin,'/admin/users?q='+name)).body.match(/href="\/admin\/users\/(\d+)"/)?.[1];
const wid=await memberId('qa_service_owner'),rid=await memberId('qa_service_staff');check('fixture members found',!!wid&&!!rid&&wid!==rid);
check('display admin link',(await req(admin,'/admin/staff-menus')).body.includes(adminPath));
check('admin display page private',(await req(admin,adminPath)).cache.includes('no-store'));
check('guest and member denied admin grant list',(await req(guest,adminPath)).status===403&&(await req(writer,adminPath)).status===403);
check('no grant no staff access',(await req(writer,staffPath)).status===403&&(await req(guest,staffPath)).status===403);
check('create QA display group',(await req(admin,'/admin/groups',{name:'QA Display Delegation',sort_order:'0'})).status===303);
const gid=(await req(admin,'/admin/groups')).body.match(/QA Display Delegation<\/td>.*?\/admin\/group-access\/(\d+)"/)?.[1];check('group identified',!!gid);
const vals={slug:'qa-display',group_id:gid,name:'QA Display Board',description:'Initial display',skin:'list',page_size:'20',sort_order:'0',list_level:'0',read_level:'0',write_level:'2',comment_level:'2',download_level:'0',enabled:'1',read_cost:'0',download_cost:'0',upload_count:'10',upload_bytes:'20000000',upload_level:'2'};
check('create display board',(await req(admin,'/admin/boards',vals)).status===303);
check('create second board',(await req(admin,'/admin/boards',{...vals,slug:'qa-display-other',name:'QA Second Display Board'})).status===303);
const listing=(await req(admin,'/admin/boards')).body,bid=listing.match(/qa-display<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1],oid=listing.match(/qa-display-other<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1];check('board IDs found',!!bid&&!!oid&&bid!==oid);
const edit=staffPath+'/'+bid,other=staffPath+'/'+oid,write={user_id:wid,board_id:bid,permission:'write',confirm:'1'},read={user_id:rid,board_id:bid,permission:'read',confirm:'1'};
check('grant requires confirmation',(await req(admin,adminPath,{...write,confirm:'0'})).status===400);
check('nonadmin grant denied',(await req(writer,adminPath,write)).status===403);
check('grant CSRF and Origin protected',(await req(admin,adminPath,write,{noCsrf:true})).status===403&&(await req(admin,adminPath,write,{origin:'https://example.invalid'})).status===403);
check('invalid scope rejected',(await req(admin,adminPath,{...write,permission:'delete'})).status===400);
check('grant exact read and write',(await req(admin,adminPath,write)).status===303&&(await req(admin,adminPath,read)).status===303);
check('duplicate grant denied',(await req(admin,adminPath,write)).status===409);
check('staff landing linked',(await req(writer,'/staff')).body.includes(staffPath));
const staffList=await req(writer,staffPath);
check('only assigned board displayed',staffList.status===200&&staffList.body.includes('href="'+edit+'"')&&!staffList.body.includes('href="'+other+'"'));
check('writer only gets allowed form fields',(await req(writer,edit)).body.includes('name="description"')&&(await req(writer,edit)).body.includes('name="page_size"')&&!(await req(writer,edit)).body.includes('name="read_cost"'));
check('reader no write controls',(await req(reader,edit)).status===200&&!(await req(reader,edit)).body.includes('name="page_size"'));
check('unassigned direct and guest denied',(await req(writer,other)).status===403&&(await req(guest,edit)).status===403);
const update={revision:'0',description:'Updated <b>display</b>',page_size:'30',confirm:'1'};
check('read does not imply write',(await req(reader,edit,update)).status===409);
check('unassigned board write denied',(await req(writer,other,update)).status===409);
check('explicit confirmation required',(await req(writer,edit,{...update,confirm:'0'})).status===400);
check('display write CSRF and Origin protected',(await req(writer,edit,update,{noCsrf:true})).status===403&&(await req(writer,edit,update,{origin:'https://example.invalid'})).status===403);
check('bounds validated',(await req(writer,edit,{...update,page_size:'51'})).status===400&&(await req(writer,edit,{...update,description:'x'.repeat(501)})).status===400);
check('write exact display settings ignoring unrelated fields',(await req(writer,edit,{...update,name:'Not allowed',read_level:'10',read_cost:'1000',enabled:'0',group_id:'1',skin:'gallery'})).status===303);
const pub=await req(guest,'/board/qa-display');check('public board stays visible with total instead of description',pub.status===200&&pub.body.includes('class="board-total muted"')&&!pub.body.includes('class="board-description')&&!pub.body.includes('Updated <b>display</b>')&&pub.body.includes('QA Display Board'));
check('stored description remains escaped in delegated editor',(await req(writer,edit)).body.includes('Updated &lt;b&gt;display&lt;/b&gt;'));
check('revision increment and new page size',(await req(writer,edit)).body.includes('목록 수: 30 · 수정 번호 1'));
check('stale edit blocked',(await req(writer,edit,update)).status===409);
check('admin retains board policy access',(await req(writer,'/admin/boards/'+bid)).status===403);
check('admin direct edit increments revision',(await req(admin,'/admin/boards/'+bid,{...vals,description:'Admin display edit',page_size:'35'})).status===303);
check('admin change invalidates staff form',(await req(writer,edit,{...update,revision:'1'})).status===409&&(await req(writer,edit)).body.includes('수정 번호 2'));
check('current version update succeeds',(await req(writer,edit,{...update,revision:'2',description:'Reviewed display',page_size:'40'})).status===303);
check('revoke writer only',(await req(admin,adminPath+'/revoke',write)).status===303&&(await req(writer,edit)).status===403&&(await req(reader,edit)).status===200);
check('writer grant restored explicitly',(await req(admin,adminPath,write)).status===303);
const group='/admin/group-access/'+gid;
check('restrict group',(await req(admin,group,{previous:'0',members_only:'1',confirm:'1'})).status===303);
check('group restriction revokes both grants',(await req(writer,edit)).status===403&&(await req(reader,edit)).status===403&&(await req(writer,edit,{...update,revision:'3'})).status===409);
check('restricted board cannot grant',(await req(admin,adminPath,write)).status===409);
check('reopen group without restoring grants',(await req(admin,group,{previous:'1',members_only:'0',confirm:'1'})).status===303&&(await req(writer,edit)).status===403);
check('leave one exact read grant for restore',(await req(admin,adminPath,read)).status===303&&(await req(reader,edit)).status===200);
const reopened=await req(guest,'/board/qa-display');check('display public after reopen',reopened.status===200&&reopened.body.includes('QA Display Board')&&reopened.body.includes('class="board-total muted"'));
check('updated description preserved after reopen',(await req(reader,edit)).body.includes('Reviewed display'));
console.log('Board display delegation E2E '+count+' passed');
