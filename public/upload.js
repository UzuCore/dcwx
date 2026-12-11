document.querySelectorAll('form[data-upload]').forEach(form=>{
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const file=form.querySelector('input[type=file]')?.files?.[0];
  const status=form.querySelector('[role=status]'), button=form.querySelector('button[type=submit]');
  if(!file||!status||!button)return;
  if(file.size<1||file.size>20000000){status.textContent='파일은 20MB 이하만 등록할 수 있습니다.';return;}
  button.disabled=true;status.textContent='업로드 중입니다…';
  try{
   const csrf=form.querySelector('input[name=csrf]').value,headers={'Content-Type':'application/octet-stream','X-CB-CSRF':csrf,'X-CB-File-Name':encodeURIComponent(file.name),'X-CB-File-Size':String(file.size)};
   const image=form.dataset.gallery==='1'&&file.size>=24&&file.size<=5000000&&['image/jpeg','image/png','image/webp'].includes(file.type);
   const upload=inline=>fetch(form.action,{method:'POST',headers:{...headers,...(inline?{'X-CB-Inline-Image':'1'}:{})},body:file,credentials:'same-origin'});
   let response=await upload(image),data=await response.json();
   // Unsupported/animated raster remains an ordinary attachment. Retry only before reservation.
   if(image&&response.status===400&&data.code==='raster_invalid'){response=await upload(false);data=await response.json();}
   if(!response.ok||!data.ok)throw Error(data.message||'업로드 실패');
   if(data.thumbnailEligible&&window.cbAttachThumbnail){status.textContent='미리보기 생성 중입니다…';await window.cbAttachThumbnail(file,data,form.action,csrf);}
   location.reload();
  }catch(error){status.textContent=error instanceof Error?error.message:'업로드 실패';button.disabled=false;}
 });
});
