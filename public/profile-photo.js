// Image conversion runs only on the member's device; no original file is transmitted.
(()=>{
 const form=document.querySelector('form[data-profile-photo]');if(!form)return;
 const file=form.querySelector('input[type=file]'),value=form.querySelector('[name=photo]'),button=form.querySelector('button'),status=form.querySelector('[role=status]');
 let revision=0;
 button.disabled=true;
 file.addEventListener('change',async()=>{
  const run=++revision;button.disabled=true;value.value='';status.textContent='';
  const f=file.files?.[0];if(!f)return;
  if(f.size>5000000||!['image/jpeg','image/png','image/webp'].includes(f.type)){status.textContent='5MB 이하 PNG·JPEG·WebP 파일을 선택하세요.';return;}
  try{
   const encoded=await window.cbRasterVariant(f,32768,true);
   if(run!==revision)return;
   const url='data:image/webp;base64,'+encoded;
   value.value=encoded;
   form.querySelector('img').src=url;form.querySelector('img').hidden=false;
   status.textContent='128 × 128 사진 준비 완료';button.disabled=false;
  }catch{if(run===revision)status.textContent='이미지를 변환할 수 없습니다. 다른 파일을 선택하세요.';}
 });
 form.addEventListener('submit',event=>{if(!value.value){event.preventDefault();status.textContent='사진을 먼저 선택하세요.';}});
})();
