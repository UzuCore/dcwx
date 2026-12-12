// Isolated localhost integration test for inline raster image lifecycle.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:8794';
const admin=new Map(),guest=new Map();
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64');
let count=0;
function check(name,ok){assert.ok(ok,name);count++;console.log('PASS '+name);}
async function req(j,path,fields,raw){
 const headers={Origin:base};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;
 if(raw){body=raw;Object.assign(headers,{'Content-Type':'application/octet-stream','X-CB-CSRF':j.get('cb_csrf')||'','X-CB-File-Name':'qa.png','X-CB-File-Size':String(raw.byteLength),'X-CB-Inline-Image':'1'});}
 else if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''});}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i));}
 const bytes=Buffer.from(await r.arrayBuffer());
 return {status:r.status,body:bytes.toString(),bytes,location:r.headers.get('location'),type:r.headers.get('content-type'),cache:r.headers.get('cache-control'),corp:r.headers.get('cross-origin-resource-policy')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');
check('local test admin sign-in',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
const created=await req(admin,'/board/free/write',{title:'QA image post',body:'QA image text',secret:'1'});
check('private fixture post created',created.status===303);
const post=created.location,id=post.split('/').at(-1);
check('saved post editor has attachment configuration',(await req(admin,post+'/edit')).body.includes('data-images='));
const file=await req(admin,post+'/attachments',undefined,png);
check('image upload',file.status===201);
const data=JSON.parse(file.body),url=data.location;
check('stable attachment address',url==='/media/'+id+'/'+data.id);
const image=await req(admin,url);
check('image bytes and safe MIME',image.status===200&&image.type==='image/png'&&image.bytes.equals(png));
check('private cache and resource policy',image.cache.includes('no-store')&&image.corp==='same-origin');
check('private attachment is not public',(await req(guest,url)).status===404);
const head=async(j,path)=>fetch(base+path,{method:'HEAD',headers:{Cookie:[...j].map(([k,v])=>k+'='+v).join('; ')},redirect:'manual'});
const meta=await head(admin,url);
check('authorized image HEAD preserves MIME and length without body',meta.status===200&&meta.headers.get('content-type')==='image/png'&&Number(meta.headers.get('content-length'))===png.byteLength&&(await meta.arrayBuffer()).byteLength===0&&meta.headers.get('cache-control').includes('no-store'));
const fileHead=await head(admin,post+'/attachments/'+data.id);
check('authorized attachment HEAD preserves length without body',fileHead.status===200&&Number(fileHead.headers.get('content-length'))===png.byteLength&&(await fileHead.arrayBuffer()).byteLength===0);
const deniedFile=await req(guest,post+'/attachments/'+data.id);
check('private image and attachment HEAD retain GET denial policy',(await head(guest,url)).status===404&&[403,404].includes(deniedFile.status)&&(await head(guest,post+'/attachments/'+data.id)).status===deniedFile.status);
check('image inserted in post',(await req(admin,post+'/edit',{title:'QA image post',body:'<p>QA image text</p><img src="'+url+'" alt="QA">',body_format:'html'})).status===303);
check('saved body includes authorized image',(await req(admin,post)).body.includes('<img src="'+url+'"'));
check('normal attachment download preserved',(await req(admin,post+'/attachments/'+data.id)).bytes.equals(png));
check('trash post',(await req(admin,post+'/delete',{})).status===303);
check('trashed image not served',(await req(admin,url)).status===404);
check('restore post',(await req(admin,'/admin/posts/'+id+'/restore',{})).status===303);
check('restored image intact',(await req(admin,url)).bytes.equals(png));
check('delete attachment',(await req(admin,post+'/attachments/'+data.id+'/delete',{})).status===303);
check('deleted inline reference hidden',!(await req(admin,post)).body.includes('<img src="'+url+'"'));
check('deleted image unavailable',(await req(admin,url)).status===404);
console.log('Inline image E2E '+count+' passed');
