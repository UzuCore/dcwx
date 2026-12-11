// Local-only end-to-end validation of access approvals and all file routes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794';
const admin=new Map(),reader=new Map(),other=new Map(),guest=new Map();
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64');
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base};
 if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;
 if(opts.raw){body=opts.raw;Object.assign(headers,{'Content-Type':'application/octet-stream','X-CB-CSRF':j.get('cb_csrf')||'','X-CB-File-Name':'qa.png','X-CB-File-Size':String(body.byteLength),'X-CB-Inline-Image':'1'});}
 else if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 const bytes=Buffer.from(await r.arrayBuffer());return {status:r.status,body:bytes.toString(),bytes,location:r.headers.get('location'),type:r.headers.get('content-type')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');check('access QA admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
const settings={site_name:'CloudBoard',site_description:'QA',registration:'1',default_member_level:'2',points_enabled:'1',signup_points:'30'};
check('enable point fixture',(await req(admin,'/admin/settings',settings)).status===303);
for(const [j,name] of [[reader,'qa_access_reader'],[other,'qa_access_other']]){
 await req(j,'/register');check('register '+name,(await req(j,'/register',{username:name,email:name+'@example.invalid',display_name:name,password:'QA-access-test-1234',confirm:'QA-access-test-1234'})).status===303);
}
const balance=async(j,n)=>{const r=await req(j,'/account/points');return r.status===200&&r.body.includes('보유 포인트<strong>'+n+' P');};
check('initial credits',await balance(reader,30)&&await balance(other,30));
const vals={slug:'qa-paid',group_id:'1',name:'QA Paid',skin:'list',page_size:'20',sort_order:'9',list_level:'0',read_level:'0',write_level:'2',comment_level:'2',download_level:'2',enabled:'1',read_cost:'10',download_cost:'7',upload_count:'10',upload_bytes:'20000000',upload_level:'2'};
check('paid board created',(await req(admin,'/admin/boards',vals)).status===303);
const boardList=await req(admin,'/admin/boards'),bid=boardList.body.match(/qa-paid<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1];
check('paid board id',!!bid);
check('paid settings persisted',(await req(admin,'/admin/boards/'+bid)).body.includes('name="read_cost" type="number" value="10"'));
const marker='PaidBodyUniqueNeedle';
const created=await req(admin,'/board/qa-paid/write',{title:'QA paid post',body:marker});check('paid post created',created.status===303);
const post=created.location,id=post.split('/').at(-1);
const uploaded=await req(admin,post+'/attachments',undefined,{raw:png});check('paid post image uploaded',uploaded.status===201);
const file=JSON.parse(uploaded.body),media=file.location,download=post+'/attachments/'+file.id;
check('paid post rich body saved',(await req(admin,post+'/edit',{title:'QA paid post',body:'<p>'+marker+'</p><img src="'+media+'" alt="QA raster">',body_format:'html'})).status===303);
check('admin exempt',(await req(admin,post)).body.includes(marker)&&(await req(admin,media)).bytes.equals(png));
check('guest sees gate not body',(await req(guest,post)).body.includes('게시글 열람 포인트')&&!(await req(guest,post)).body.includes(marker));
check('no guest charge',(await req(guest,post+'/access/read',{price:'10'})).status===403);
check('GET approval has no side effects',(await req(reader,post+'/access/read?price=10')).status===404&&await balance(reader,30));
check('member sees gate before purchase',!(await req(reader,post)).body.includes(marker)&&await balance(reader,30));
check('locked search never exposes body match',!(await req(reader,'/board/qa-paid?q='+marker)).body.includes('QA paid post'));
check('direct image locked',(await req(reader,media)).status===404);
check('direct file locked',(await req(reader,download)).status===404);
check('comment requires read access',(await req(reader,post+'/comment',{body:'before access'})).status===404);
check('download approval requires read approval',(await req(reader,post+'/access/download',{price:'7'})).status===403);
check('approval requires valid CSRF',(await req(reader,post+'/access/read',{price:'10'},{noCsrf:true})).status===403);
check('approval requires same origin',(await req(reader,post+'/access/read',{price:'10'},{origin:'https://example.invalid'})).status===403);
check('price tampering rejected',(await req(reader,post+'/access/read',{price:'1'})).status===409&&await balance(reader,30));
const reads=await Promise.all([req(reader,post+'/access/read',{price:'10'}),req(reader,post+'/access/read',{price:'10'})]);
check('concurrent read approvals idempotent',reads.every(r=>r.status===303)&&await balance(reader,20));
const view=await req(reader,post);
check('paid body available',view.body.includes(marker)&&view.body.includes('첨부파일 이용 포인트'));
check('download gate hides inline media',!view.body.includes('<img src="'+media+'"'));
check('file still locked after read approval',(await req(reader,download)).status===403);
check('image still locked after read approval',(await req(reader,media)).status===404);
check('second member has no inherited access',!(await req(other,post)).body.includes(marker)&&await balance(other,30));
const downloads=await Promise.all([req(reader,post+'/access/download',{price:'7'}),req(reader,post+'/access/download',{price:'7'})]);
check('concurrent download approvals idempotent',downloads.every(r=>r.status===303)&&await balance(reader,13));
check('original file byte identity',(await req(reader,download)).bytes.equals(png));
check('inline image byte identity',(await req(reader,media)).bytes.equals(png));
check('body embeds authorized image',(await req(reader,post)).body.includes('<img src="'+media+'"'));
check('repeat approvals and fetches never charge twice',(await req(reader,post+'/access/read',{price:'10'})).status===303&&(await req(reader,post+'/access/download',{price:'7'})).status===303&&await balance(reader,13));
check('paid ledger has two classified entries',(await req(reader,'/account/points')).body.includes('첨부파일 이용 #'+id)&&(await req(reader,'/account/points')).body.includes('게시글 열람 #'+id));
check('fee change',(await req(admin,'/admin/boards/'+bid,{...vals,read_cost:'20',download_cost:'20'})).status===303);
check('old grant survives fee change',(await req(reader,media)).bytes.equals(png)&&await balance(reader,13));
check('stale quote rejected',(await req(other,post+'/access/read',{price:'10'})).status===409&&await balance(other,30));
check('current read fee charged',(await req(other,post+'/access/read',{price:'20'})).status===303&&await balance(other,10));
check('insufficient funds fail atomically',(await req(other,post+'/access/download',{price:'20'})).status===409&&await balance(other,10)&&(await req(other,media)).status===404);
const secret=await req(admin,'/board/qa-paid/write',{title:'private fixture',body:'hidden body',secret:'1'});
check('private post fixture',secret.status===303);
check('points cannot buy private access',(await req(reader,secret.location+'/access/read',{price:'20'})).status===404&&await balance(reader,13));
const own=await req(reader,'/board/qa-paid/write',{title:'Reader owned',body:'owner exempt'});
check('owner post created',own.status===303);
check('owner is exempt from paid read',(await req(reader,own.location)).body.includes('owner exempt')&&(await req(reader,own.location+'/access/read',{price:'20'})).status===303&&await balance(reader,13));
check('paid post movement cannot weaken fee',(await req(admin,'/admin/posts/'+id+'/move',{source_id:bid,target_id:'2'})).status===409);
const copyForm=await req(admin,'/admin/posts/'+id+'/copy'),copyKey=copyForm.body.match(/name="request_id" value="([a-f0-9]{64})"/)?.[1];
check('copy form available',!!copyKey);
check('copy cannot weaken fee',(await req(admin,'/admin/posts/'+id+'/copy',{source_id:bid,target_id:'2',request_id:copyKey})).status===409);
check('block existing reader access by board level',(await req(admin,'/admin/boards/'+bid,{...vals,read_cost:'20',download_cost:'20',read_level:'3'})).status===303&&(await req(reader,post)).status===403&&(await req(reader,media)).status===404);
check('restore board level',(await req(admin,'/admin/boards/'+bid,{...vals,read_cost:'20',download_cost:'20'})).status===303);
check('delete attachment',(await req(admin,post+'/attachments/'+file.id+'/delete',{})).status===303);
check('removed file is not served',(await req(reader,media)).status===404);
check('configure free read with paid attachment access',(await req(admin,'/admin/boards/'+bid,{...vals,read_cost:'0',download_cost:'1'})).status===303);
const empty=await req(admin,'/board/qa-paid/write',{title:'No files fixture',body:'No attachments'});
check('no attachment fixture',empty.status===303);
check('no attachment purchase fails without debit',(await req(reader,empty.location+'/access/download',{price:'1'})).status===409&&await balance(reader,13));
check('disable points globally',(await req(admin,'/admin/settings',{...settings,points_enabled:'0'})).status===303);
check('disabled fees allow ordinary public read',(await req(guest,post)).body.includes(marker)&&await balance(reader,13));
console.log('Access points E2E '+count+' passed');
