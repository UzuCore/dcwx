// Shared local, opaque sRGB WebP variant generation. Original files are never altered.
(()=>{
 function imageOnly(url,maxBytes){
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
  if(pos!==data.length||!frame||frame.length+12>maxBytes)throw Error('size');
  const result=new Uint8Array(frame.length+12);
  result.set(data.subarray(0,12));result.set(frame,12);
  new DataView(result.buffer).setUint32(4,result.length-8,true);
  return btoa(String.fromCharCode(...result));
 }
 async function variant(file,maxBytes,crop){
  if(!file||file.size<24||file.size>5000000||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('file');
  const image=await createImageBitmap(file);
  try{
   if(!image.width||!image.height||image.width>4096||image.height>4096)throw Error('size');
   const c=document.createElement('canvas');c.width=c.height=128;
   const ctx=c.getContext('2d');if(!ctx)throw Error('canvas');
   ctx.fillStyle='#ffffff';ctx.fillRect(0,0,128,128);
   if(crop){const side=Math.min(image.width,image.height);ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,128,128);}
   else{const ratio=128/Math.max(image.width,image.height),w=Math.max(1,Math.round(image.width*ratio)),h=Math.max(1,Math.round(image.height*ratio));ctx.drawImage(image,Math.floor((128-w)/2),Math.floor((128-h)/2),w,h);}
   try{return imageOnly(c.toDataURL('image/webp',0.86),maxBytes);}catch{return imageOnly(c.toDataURL('image/webp',0.65),maxBytes);}
  }finally{image.close();}
 }
 window.cbRasterVariant=variant;
 // Thumbnail upload is best effort, never a second upload of the original.
 window.cbAttachThumbnail=async(file,response,uploadUrl,csrf)=>{
  if(!response.thumbnailEligible||!Number.isSafeInteger(response.id)||response.id<1)return false;
  try{
   const thumb=await variant(file,16384,false);
   const r=await fetch(uploadUrl+'/'+response.id+'/thumbnail',{method:'POST',body:new URLSearchParams({csrf,thumbnail:thumb}),credentials:'same-origin'});
   return r.ok;
  }catch{return false;}
 };
})();
