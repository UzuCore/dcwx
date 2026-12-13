// Localhost only. Synthetic users, points, and raster files.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {profilePhoto,photoSource} from '../tests/fixtures/profile-photo.mjs';
import {galleryThumbnail} from '../tests/fixtures/gallery-thumbnail.mjs';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),guest=new Map(),other=new Map();
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,opts={}){
 const headers={Origin:opts.origin||base,...opts.headers};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;
 if(opts.raw){body=opts.raw;Object.assign(headers,{'Content-Type':'application/octet-stream','X-CB-CSRF':j.get('cb_csrf')||'','X-CB-File-Name':'qa.webp','X-CB-File-Size':String(body.byteLength),'X-CB-Inline-Image':'1'});}
 else if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:opts.noCsrf?'':j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 const bytes=Buffer.from(await r.arrayBuffer());return {status:r.status,body:bytes.toString('utf8'),bytes,location:r.headers.get('location'),type:r.headers.get('content-type'),cache:r.headers.get('cache-control'),corp:r.headers.get('cross-origin-resource-policy')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8')),settings={site_name:'CloudBoard',site_description:'QA',registration:'1',default_member_level:'2',points_enabled:'1',signup_points:'0'};
await req(admin,'/login');check('expiry admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
const username='qa_expiry_member',password='QA-expiry-local-1234';
const policy='/admin/point-expiry';
const memberId=async()=>{const users=await req(admin,'/admin/users?q='+username);return users.body.match(/href="\/admin\/users\/(\d+)"/)?.[1];};
const adjustment=(uid,delta)=>req(admin,'/admin/points',{user_id:uid,delta:String(delta),reason:'QA adjustment',request_id:randomBytes(32).toString('hex')});
const points=async()=> (await req(member,'/account/points')).body;
if(process.argv.includes('--settlement')){
 await req(member,'/login');check('settlement member login',(await req(member,'/login',{account:username,password})).status===303);
 const uid=await memberId();check('settlement member found',!!uid);
 check('expired pending excluded before cron',(await points()).includes('사용 가능 포인트<strong>70 P')&&(await points()).includes('만료 정산 대기 25 P'));
 check('expired funds cannot be debited',(await adjustment(uid,-80)).status===409);
 check('permanent funds usable before cron',(await adjustment(uid,-10)).status===303&&(await points()).includes('사용 가능 포인트<strong>60 P'));
 const cron=async()=>fetch('http://127.0.0.1:8795/cdn-cgi/local/scheduled');
 check('scheduled expiry executes',(await cron()).ok);
 const after=await points();check('expiry charged once, remaining permanent balance unchanged',after.includes('보유 포인트<strong>60 P')&&after.includes('유효기간 만료')&&after.includes('-25 P'));
 check('repeat cron idempotent',(await cron()).ok&&(await points()).includes('보유 포인트<strong>60 P'));
 check('disable points',(await req(admin,'/admin/settings',{...settings,points_enabled:'0'})).status===303);
 console.log('Expiry settlement E2E '+count+' passed');
}else{
 check('points policy admin only',(await req(guest,policy)).status===403);
 check('invalid expiry days denied',(await req(admin,policy,{days:'366'})).status===400);
 check('enable automatic points',(await req(admin,'/admin/settings',settings)).status===303);
 check('enable expiry 10 days',(await req(admin,policy,{days:'10'})).status===303);
 await req(member,'/register');check('expiry fixture signup',(await req(member,'/register',{username,email:username+'@example.invalid',display_name:'Expiry Member',password,confirm:password})).status===303);
 const uid=await memberId();check('member id',!!uid);
 check('manual permanent credit',(await adjustment(uid,40)).status===303&&(await points()).includes('보유 포인트<strong>40 P'));
 const board={slug:'qa-gallery',group_id:'1',name:'QA Gallery',skin:'gallery',page_size:'20',sort_order:'9',list_level:'0',read_level:'0',write_level:'2',comment_level:'2',download_level:'0',enabled:'1',read_cost:'0',download_cost:'0',write_points:'30',comment_points:'0',upload_count:'10',upload_bytes:'20000000',upload_level:'2'};
 check('gallery board created',(await req(admin,'/admin/boards',board)).status===303);
 const bid=(await req(admin,'/admin/boards')).body.match(/qa-gallery<\/td>.*?\/admin\/boards\/(\d+)"/)?.[1];check('gallery board found',!!bid);
 const rules={body_min:'1',body_max:'20000',write_template:'',edit_comment_limit:'0',delete_comment_limit:'0',search_enabled:'1',gallery_preview:'1',reply_enabled:'0',extra_label_1:'',extra_label_2:''};
 check('gallery preview enabled',(await req(admin,'/admin/board-policy/'+bid,rules)).status===303);
 const post=await req(member,'/board/qa-gallery/write',{title:'QA expiry first',body:'body'});check('first expiring reward',post.status===303&&(await points()).includes('유효기간 있는 포인트 30 P'));
 check('new policy only affects future reward',(await req(admin,policy,{days:'2'})).status===303);
 const next=await req(member,'/board/qa-gallery/write',{title:'QA expiry second',body:'body'});check('second expiring reward',next.status===303&&(await points()).includes('유효기간 있는 포인트 60 P'));
 check('FIFO debit',(await adjustment(uid,-35)).status===303&&(await points()).includes('사용 가능 포인트<strong>65 P')&&(await points()).includes('유효기간 있는 포인트 25 P'));
 check('disable expiry for future credits',(await req(admin,policy,{days:'0'})).status===303);
 check('future permanent reward',(await req(member,'/board/qa-gallery/write',{title:'QA permanent reward',body:'body'})).status===303&&(await points()).includes('사용 가능 포인트<strong>95 P')&&(await points()).includes('유효기간 있는 포인트 25 P'));
 const raw=Buffer.from(photoSource,'base64'),pid=next.location.split('/').at(-1),file=await req(member,next.location+'/attachments',undefined,{raw});
 check('eligible original image upload',file.status===201&&JSON.parse(file.body).thumbnailEligible===true);
 const a=JSON.parse(file.body),put=next.location+'/attachments/'+a.id+'/thumbnail',thumb='/thumbnail/'+pid+'/'+a.id;
 check('original bytes preserved',(await req(guest,a.location)).bytes.equals(raw));
 check('thumbnail unavailable until generated',(await req(guest,thumb)).status===404);
 await req(other,'/login');check('other user login',(await req(other,'/login',{account:'qa_service_staff',password:'QA-service-test-1234'})).status===303);
 check('other user cannot attach derivative',(await req(other,put,{thumbnail:profilePhoto})).status===409);
 check('thumbnail CSRF protected',(await req(member,put,{thumbnail:profilePhoto},{noCsrf:true})).status===403);
 check('invalid thumbnail dimensions denied',(await req(member,put,{thumbnail:photoSource})).status===400);
 check('384px thumbnail stored',(await req(member,put,{thumbnail:galleryThumbnail})).status===201);
 check('duplicate thumbnail immutable',(await req(member,put,{thumbnail:profilePhoto})).status===409);
 const view=await req(guest,thumb);check('public derivative bytes and safe headers',view.status===200&&view.type==='image/webp'&&view.bytes.equals(Buffer.from(galleryThumbnail,'base64'))&&view.cache.includes('no-store')&&view.corp==='same-origin');
 check('cross site embed blocked',(await req(guest,thumb,undefined,{headers:{'Sec-Fetch-Site':'cross-site'}})).status===404);
 check('gallery prefers derivative',(await req(guest,'/board/qa-gallery')).body.includes('src="'+thumb+'"'));
 check('download restriction still permits only the published derivative',(await req(admin,'/admin/boards/'+bid,{...board,download_level:'2'})).status===303&&(await req(guest,thumb)).status===200&&(await req(guest,a.location)).status===404&&(await req(guest,'/board/qa-gallery')).body.includes('src="'+thumb+'"'));
 check('original remains intact for authorized member',(await req(member,a.location)).bytes.equals(raw));
 check('restore original download policy',(await req(admin,'/admin/boards/'+bid,board)).status===303);
 check('turn off preview hides derivative',(await req(admin,'/admin/board-policy/'+bid,{...rules,gallery_preview:'0'})).status===303&&(await req(guest,thumb)).status===404);
 check('original remains accessible when preview off',(await req(guest,a.location)).bytes.equals(raw));
 check('enable preview again',(await req(admin,'/admin/board-policy/'+bid,rules)).status===303&&(await req(guest,thumb)).status===200);
 check('trash hides derivative',(await req(admin,next.location+'/delete',{})).status===303&&(await req(guest,thumb)).status===404);
 check('restore retains derivative',(await req(admin,'/admin/posts/'+pid+'/restore',{})).status===303&&(await req(guest,thumb)).status===200);
 check('delete attachment cleans derivative',(await req(member,next.location+'/attachments/'+a.id+'/delete',{})).status===303&&(await req(guest,thumb)).status===404);
 check('quota returned to zero',(await req(admin,'/admin/thumbnails')).body.includes('0 / 512'));
 check('thumbnail lifecycle did not change points',(await points()).includes('사용 가능 포인트<strong>95 P'));
 console.log('Expiry/thumbnail E2E '+count+' passed');
}
