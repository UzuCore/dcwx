// Local Pages + real workerd D1/R2. Never targets production.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
const base='http://127.0.0.1:8794',admin=new Map(),member=new Map(),guest=new Map();
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk0sAAAAASUVORK5CYII=','base64'),file=Buffer.from('compose fixture');
let count=0;
const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);count++};
async function req(j,path,fields,raw,extra={}){
 const headers={Origin:base,'Sec-Purpose':'prefetch',...extra};if(j.size)headers.Cookie=[...j].map(([k,v])=>k+'='+v).join('; ');
 let body;
 if(raw){body=raw;Object.assign(headers,{'Content-Type':'application/octet-stream','X-CB-CSRF':j.get('cb_csrf')||'','X-CB-File-Size':String(raw.length)});}
 else if(fields){headers['Content-Type']='application/x-www-form-urlencoded';body=new URLSearchParams({...fields,csrf:j.get('cb_csrf')||''})}
 const r=await fetch(base+path,{method:body?'POST':'GET',headers,body,redirect:'manual'});
 for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(pair.slice(i+1))j.set(pair.slice(0,i),pair.slice(i+1));else j.delete(pair.slice(0,i))}
 const bytes=Buffer.from(await r.arrayBuffer());return {status:r.status,body:bytes.toString(),bytes,location:r.headers.get('location'),cache:r.headers.get('cache-control')};
}
const creds=JSON.parse(readFileSync('.wrangler/e2e/private/initial-admin.json','utf8'));
await req(admin,'/login');check('compose admin login',(await req(admin,'/login',{account:creds.username,password:creds.password})).status===303);
await req(member,'/login');check('ordinary member login',(await req(member,'/login',{account:'qa_other',password:'LocalOnly-New-QA-123456'})).status===303);
await req(guest,'/');
const write='/board/free/write',uploads='/board/free/compose-uploads';
const page=await req(member,write);
check('member can attach before saving',page.status===200&&page.body.includes('data-compose-panel')&&page.body.includes('data-images='));
const nonce=page.body.match(/name="compose_id" value="([a-f0-9]{32})"/)?.[1],draft=page.body.match(/name="draft_id" value="([a-f0-9]{32})"/)?.[1];check('composition nonce present',!!nonce&&!!draft);
const upload=(j,data,name,inline=false,compose=nonce)=>req(j,uploads,null,data,{'X-CB-Compose':compose,'X-CB-File-Name':encodeURIComponent(name),...(inline?{'X-CB-Inline-Image':'1'}:{})});
check('guest stage upload denied',(await upload(guest,file,'denied.txt')).status===403);
check('invalid raster denied',(await upload(member,file,'fake.png',true)).status===400);
const a=await upload(member,file,'compose.txt'),b=await upload(member,png,'compose.png',true);
check('ordinary and inline staged uploads accepted',a.status===201&&b.status===201);
const text=JSON.parse(a.body),image=JSON.parse(b.body),ids=JSON.stringify([text.id,image.id]);
check('private preview reads exact image',(await req(member,image.location)).bytes.equals(png));
check('guest and different member cannot read private preview',(await req(guest,image.location)).status===404&&(await req(admin,image.location)).status===404);
check('different member sees no staged files',JSON.parse((await req(admin,uploads+'?compose_id='+nonce)).body).items.length===0);
const listing=JSON.parse((await req(member,uploads+'?compose_id='+nonce)).body).items;
check('stage list includes two files without keys',listing.length===2&&listing.every(x=>!x.object_key));
const fields={title:'QA compose attachment',body:'<p>Compose body</p><img src="'+image.location+'" alt="Inline fixture">',body_format:'html',compose_id:nonce,compose_files:ids,secret:'1'};
const saved=await req(member,'/board/free/drafts',{op:'save',id:draft,revision:'0',reply_to:'0',...fields});
check('draft saves inline and attachment references',saved.status===200);
const loaded=JSON.parse((await req(member,'/board/free/drafts?op=load&id='+draft+'&reply_to=0')).body).payload;
check('draft reload preserves both references',loaded.body.includes(image.location)&&loaded.compose_files===ids&&loaded.compose_id===nonce);
check('cross-account publish denied',(await req(admin,write,{...fields,secret:'0'})).status===409);
check('missing image selection fails closed',(await req(member,write,{...fields,compose_files:JSON.stringify([text.id])})).status===400);
const made=await req(member,write,{...fields,draft_id:draft,draft_revision:'1'},null,{'X-CB-Compose-Submit':'1'});
check('publish succeeds in one request',made.status===200);
const result=JSON.parse(made.body),post=result.location;check('new post address',/^\/board\/free\/post\/\d+$/.test(post));
const attachment=result.attachments.find(x=>x.stageId===text.id),inline=result.attachments.find(x=>x.stageId===image.id);
check('both files linked',!!attachment&&!!inline);
const finalImage='/media/'+post.split('/').at(-1)+'/'+inline.id;
check('final body uses final media path',(await req(member,post)).body.includes('src="'+finalImage+'"')&&!(await req(member,post)).body.includes(image.location));
check('final attachment bytes preserved',(await req(member,post+'/attachments/'+attachment.id)).bytes.equals(file)&&(await req(member,finalImage)).bytes.equals(png));
check('private post image not public',(await req(guest,finalImage)).status===404);
check('stage media gone after publication',(await req(member,image.location)).status===404);
check('same submit idempotently returns original post',JSON.parse((await req(member,write,fields,null,{'X-CB-Compose-Submit':'1'})).body).location===post);
check('detail upload moved to edit',!(await req(member,post)).body.includes('data-upload')&&(await req(member,post+'/edit')).body.includes('data-compose-panel'));
check('draft removed after publishing',(await req(member,'/board/free/drafts?op=load&id='+draft+'&reply_to=0')).status===404);
const otherNonce=randomBytes(16).toString('hex'),spare=JSON.parse((await upload(member,file,'remove.txt',false,otherNonce)).body);
check('different account cannot remove staged attachment',(await req(admin,uploads+'/'+spare.id+'/delete',{compose_id:otherNonce})).status===404);
check('author can remove staged attachment',(await req(member,uploads+'/'+spare.id+'/delete',{compose_id:otherNonce})).status===200);
check('removed file absent from list',JSON.parse((await req(member,uploads+'?compose_id='+otherNonce)).body).items.length===0);
for(const x of [attachment,inline])check('published attachment deletion',(await req(member,post+'/attachments/'+x.id+'/delete',{})).status===303);
check('fixture post removed',(await req(member,post+'/delete',{})).status===303);
console.log('Compose upload E2E '+count+' passed');
