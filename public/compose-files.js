/* One attachment panel for new posts and existing post edits. */
(()=>{
 const panel=document.querySelector('[data-compose-panel]'),form=panel?.closest('form');if(!form)return;
 let cfg;try{cfg=JSON.parse(panel.dataset.config)}catch{return}
 const picker=panel.querySelector('[data-compose-file]'),list=panel.querySelector('[data-compose-list]'),status=panel.querySelector('[data-compose-status]'),id=form.elements.namedItem('compose_id'),selection=form.elements.namedItem('compose_files');
 let items=(cfg.items||[]).map(x=>({...x})),missing=[],busy=false,saving=false;
 const localFiles=new Map(),removed=new Set(),editor=()=>window.tinymce?.get('cb-post-body');
 const message=text=>{status.textContent=text};
 const csrf=()=>form.elements.namedItem('csrf').value;
 const imagePath=n=>id?'/compose-media/'+n:'/media/'+cfg.url.split('/').at(-2)+'/'+n;
 const imageFile=f=>f.size>=24&&f.size<=5000000&&['image/png','image/jpeg','image/webp'].includes(f.type);
 function sync(notify=true){
  if(selection){selection.value=JSON.stringify([...items.map(x=>x.id),...missing]);if(notify)selection.dispatchEvent(new Event('change',{bubbles:true}))}
  render();
 }
 function render(){
  picker.disabled=busy||saving||items.length+missing.length>=cfg.count;
  list.replaceChildren();
  for(const x of [...items,...missing.map(id=>({id,name:'만료되거나 사용할 수 없는 첨부 #'+id,missing:true}))]){
   const li=document.createElement('li'),name=document.createElement('span'),remove=document.createElement('button');
   name.textContent=x.name+(x.bytes?' · '+(x.bytes/1000000).toFixed(2)+' MB':'')+(x.image_mime?' · 이미지':'');
   remove.type='button';remove.className='btn secondary';remove.textContent='제거';remove.disabled=busy||saving;
   remove.addEventListener('click',()=>removeItem(x));li.append(name,remove);list.append(li);
  }
 }
 function removeImage(n){
  const ed=editor();if(ed?.initialized){const matches=[...ed.getBody().querySelectorAll('img')].filter(x=>x.getAttribute('src')===imagePath(n));if(matches.length){ed.undoManager.transact(()=>matches.forEach(x=>x.remove()));ed.save();ed.fire('change')}}
 }
 async function removeItem(x){
  if(busy||saving||!await (window.cbConfirmDelete?.('첨부파일과 본문에 삽입한 해당 이미지를 제거하시겠습니까?')??Promise.resolve(confirm('첨부파일과 본문에 삽입한 해당 이미지를 제거하시겠습니까?'))))return;
  if(busy||saving||!items.some(i=>i.id===x.id))return;
  busy=true;render();
  try{
   if(!x.missing){
    const r=await fetch(cfg.url+'/'+x.id+'/delete',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:csrf(),...(id?{compose_id:id.value}:{})})});
    if(!(id&&r.status===404)&&(!r.ok||(!id&&!r.redirected)))throw Error('첨부파일 제거에 실패했습니다.');
   }
   removeImage(x.id);items=items.filter(i=>i.id!==x.id);missing=missing.filter(n=>n!==x.id);localFiles.delete(x.id);removed.add(x.id);sync();message('첨부파일을 제거했습니다.');
  }catch(error){message(error.message)}finally{busy=false;render()}
 }
 async function uploadOne(file,inline){
  if(items.length+missing.length>=cfg.count)throw Error('첨부파일 개수 제한에 도달했습니다.');
  if(file.size<1||file.size>Math.min(cfg.bytes,inline?5000000:20000000))throw Error('파일 크기 제한을 확인하세요.');
  const headers={'Content-Type':'application/octet-stream','X-CB-CSRF':csrf(),'X-CB-File-Name':encodeURIComponent(file.name),'X-CB-File-Size':String(file.size),...(id?{'X-CB-Compose':id.value}:{})};
  const send=async image=>{const response=await fetch(cfg.url,{method:'POST',credentials:'same-origin',headers:{...headers,...(image?{'X-CB-Inline-Image':'1'}:{})},body:file});return {response,data:await response.json()}};
  let {response,data}=await send(inline);
  if(!response.ok||!data.ok||!Number.isSafeInteger(data.id)||data.id<1)throw Error(data.message||'업로드 실패');
  if(inline&&data.location!==imagePath(data.id))throw Error('이미지 주소가 올바르지 않습니다.');
  items.push({id:data.id,name:data.name||file.name,bytes:file.size,image_mime:inline?(data.image_mime||file.type):null});
  if(id&&inline)localFiles.set(data.id,file);
  if(!id&&data.thumbnailEligible&&window.cbAttachThumbnail)await window.cbAttachThumbnail(file,data,cfg.url,csrf());
  sync();return data;
 }
 async function upload(file,inline){
  if(busy||saving)throw Error('다른 첨부 작업이 진행 중입니다.');
  busy=true;render();message('업로드 중: '+file.name);
  try{const data=await uploadOne(file,inline);message('첨부 완료: '+file.name);return data}
  catch(error){message(error.message);throw error}finally{busy=false;render()}
 }
 picker.addEventListener('change',async()=>{
  if(busy||saving)return;const files=[...picker.files];picker.value='';if(!files.length)return;
  busy=true;render();let completed=0,errors=[];
  try{
   for(const file of files){message('업로드 중 '+(completed+errors.length+1)+' / '+files.length+': '+file.name);
    try{
     // Only the validated raster path may be inserted into the body.
     const raster=(cfg.gallery||cfg.images)&&imageFile(file);
     try{await uploadOne(file,!!raster)}catch(e){if(!raster||!String(e.message).includes('정지 이미지'))throw e;await uploadOne(file,false)}
     completed++;
    }catch(e){errors.push(file.name+': '+e.message)}
   }
   message(completed+'개 첨부 완료'+(errors.length?' · 실패 '+errors.length+'개: '+errors.join(' / '):''));
  }finally{busy=false;render()}
 });
 async function restore(newId,raw){
  if(!id)return;
  if(busy||saving)throw Error('첨부 작업이 끝난 뒤 임시글을 불러오세요.');
  const next=/^[a-f0-9]{32}$/.test(newId||'')?newId:crypto.randomUUID().replaceAll('-','');
  let wanted=[];try{wanted=JSON.parse(raw||'[]')}catch{}
  if(!Array.isArray(wanted))wanted=[];
  busy=true;render();
  try{
   const r=await fetch(cfg.url+'?'+new URLSearchParams({compose_id:next}),{credentials:'same-origin',cache:'no-store'});
   if(!r.ok)throw Error('임시 첨부 목록을 불러오지 못했습니다.');
   const data=await r.json();if(!Array.isArray(data.items))throw Error('임시 첨부 목록 오류');
   id.value=next;localFiles.clear();removed.clear();items=data.items.filter(x=>wanted.includes(x.id));missing=wanted.filter(n=>!items.some(x=>x.id===n));sync(false);
   message(missing.length?'만료된 첨부를 제거하거나 다시 선택하세요.':items.length?'임시 첨부파일을 불러왔습니다.':'');
  }finally{busy=false;render()}
 }
 window.cbComposeFiles={upload,restore,getItems:()=>items.filter(x=>x.image_mime).map(({id,name})=>({id,name})),isRemoved:id=>removed.has(id),isBusy:()=>busy||saving};
 form.addEventListener('submit',event=>{if(busy||saving||missing.length){event.preventDefault();event.stopImmediatePropagation();message(missing.length?'만료된 첨부파일을 제거한 후 저장하세요.':'첨부 작업이 끝난 후 저장하세요.')}},true);
 // Register after the draft handler. Its pending save must settle first.
 document.addEventListener('DOMContentLoaded',()=>form.addEventListener('submit',async event=>{
  if(event.defaultPrevented||!id||!items.length)return;
  event.preventDefault();saving=true;render();message('게시글과 첨부파일 저장 중…');
  const buttons=[...form.querySelectorAll('button[type=submit]')];buttons.forEach(x=>x.disabled=true);
  try{
   editor()?.save();
   const body=new URLSearchParams(new FormData(form));
   const r=await fetch(form.action,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/x-www-form-urlencoded','X-CB-Compose-Submit':'1'},body});
   if(!r.ok){const doc=new DOMParser().parseFromString(await r.text(),'text/html');throw Error(doc.querySelector('main')?.textContent?.trim().slice(0,300)||'저장하지 못했습니다. 작성 내용을 유지했습니다.')}
   const data=await r.json();
   if(!data.ok||!/^\/board\/[a-z][a-z0-9-]{1,39}\/post\/[1-9]\d*$/.test(data.location))throw Error('저장 결과를 확인할 수 없습니다. 다시 저장하면 중복 등록하지 않습니다.');
   if(data.thumbnailEligible&&window.cbAttachThumbnail){
    for(const x of data.attachments||[]){const file=localFiles.get(x.stageId);if(file)await window.cbAttachThumbnail(file,{id:x.id,thumbnailEligible:true},data.location+'/attachments',csrf()).catch(()=>{})}
   }
   location.assign(data.location);
  }catch(error){saving=false;buttons.forEach(x=>x.disabled=false);render();message(error.message);form.dispatchEvent(new Event('cb-compose-submit-failed'))}
 }));
 render();
})();
