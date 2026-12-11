document.querySelectorAll('form[data-upload]').forEach(form=>{
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const file=form.querySelector('input[type=file]')?.files?.[0];
  const status=form.querySelector('[role=status]'), button=form.querySelector('button[type=submit]');
  if(!file||!status||!button)return;
  if(file.size<1||file.size>20000000){status.textContent='파일은 20MB 이하만 등록할 수 있습니다.';return;}
  button.disabled=true;status.textContent='업로드 중입니다…';
  try{
   const response=await fetch(form.action,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-CB-CSRF':form.querySelector('input[name=csrf]').value,'X-CB-File-Name':encodeURIComponent(file.name),'X-CB-File-Size':String(file.size)},body:file,credentials:'same-origin'});
   const data=await response.json();
   if(!response.ok||!data.ok)throw Error(data.message||'업로드 실패');
   location.reload();
  }catch(error){status.textContent=error instanceof Error?error.message:'업로드 실패';button.disabled=false;}
 });
});
