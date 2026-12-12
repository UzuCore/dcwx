(() => {
 const box=document.querySelector('[data-share-path]');if(!box)return;
 const url=new URL(box.dataset.sharePath,location.origin).href,status=box.querySelector('[data-share-status]');
 async function copy(){
  try{await navigator.clipboard.writeText(url);status.textContent='주소를 복사했습니다.'}
  catch{
   let input=box.querySelector('[data-share-fallback]');
   if(!input){input=document.createElement('input');input.readOnly=true;input.setAttribute('aria-label','게시글 주소');input.setAttribute('data-share-fallback','');box.append(input)}
   input.value=url;input.focus();input.select();status.textContent='선택된 주소를 복사하세요.';
  }
 }
 box.querySelector('[data-copy-link]').addEventListener('click',copy);
 box.querySelector('[data-share]').addEventListener('click',async()=>{
  if(navigator.share){try{await navigator.share({title:document.title,url});status.textContent='공유했습니다.';return}catch(err){if(err.name==='AbortError')return}}
  await copy();
 });
})();
