// Image conversion runs only on the member's device; no original file is transmitted.
(()=>{
 // Canvas is opaque and uses sRGB. Retain only its single static VP8/VP8L frame,
 // excluding the browser-added color profile and all ancillary chunks.
 function imageOnly(url){
  const prefix='data:image/webp;base64,';
  if(!url.startsWith(prefix))throw Error('encoding');
  const data=Uint8Array.from(atob(url.slice(prefix.length)),c=>c.charCodeAt(0)),v=new DataView(data.buffer);
  const ascii=(at,n)=>String.fromCharCode(...data.subarray(at,at+n));
  if(data.length<24||ascii(0,4)!=='RIFF'||ascii(8,4)!=='WEBP'||v.getUint32(4,true)!==data.length-8)throw Error('container');
  let frame=null,pos=12;
  while(pos+8<=data.length){
   const name=ascii(pos,4),n=v.getUint32(pos+4,true),next=pos+8+n+(n&1);
   if(next>data.length||['ANIM','ANMF','ALPH'].includes(name))throw Error('frame');
   if(name==='VP8 '||name==='VP8L'){if(frame)throw Error('multiple frames');frame=data.subarray(pos,next);}
   pos=next;
  }
  if(pos!==data.length||!frame||frame.length+12>32768)throw Error('size');
  const result=new Uint8Array(frame.length+12);
  result.set(data.subarray(0,12));result.set(frame,12);
  new DataView(result.buffer).setUint32(4,result.length-8,true);
  return prefix+btoa(String.fromCharCode(...result));
 }
 const form=document.querySelector('form[data-profile-photo]');if(!form)return;
 const file=form.querySelector('input[type=file]'),value=form.querySelector('[name=photo]'),button=form.querySelector('button'),status=form.querySelector('[role=status]');
 let revision=0;
 button.disabled=true;
 file.addEventListener('change',async()=>{
  const run=++revision;button.disabled=true;value.value='';status.textContent='';
  const f=file.files?.[0];if(!f)return;
  if(f.size>5000000||!['image/jpeg','image/png','image/webp'].includes(f.type)){status.textContent='5MB 이하 PNG·JPEG·WebP 파일을 선택하세요.';return;}
  let image;
  try{
   image=await createImageBitmap(f);
   if(run!==revision)return;
   if(!image.width||!image.height||image.width>4096||image.height>4096)throw Error('size');
   const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');
   if(!ctx)throw Error('canvas');
   const side=Math.min(image.width,image.height);
   ctx.fillStyle='#ffffff';ctx.fillRect(0,0,128,128);
   ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,128,128);
   let url;
   try{url=imageOnly(c.toDataURL('image/webp',0.86));}catch{url=imageOnly(c.toDataURL('image/webp',0.65));}
   if(run!==revision)return;
   if(!url.startsWith('data:image/webp;base64,')||url.length>43715)throw Error('encoding');
   value.value=url.slice('data:image/webp;base64,'.length);
   form.querySelector('img').src=url;form.querySelector('img').hidden=false;
   status.textContent='128 × 128 사진 준비 완료';button.disabled=false;
  }catch{if(run===revision)status.textContent='이미지를 변환할 수 없습니다. 다른 파일을 선택하세요.';}
  finally{image?.close();}
 });
 form.addEventListener('submit',event=>{if(!value.value){event.preventDefault();status.textContent='사진을 먼저 선택하세요.';}});
})();
