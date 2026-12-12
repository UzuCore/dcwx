export const MAX_IMAGE_BYTES=5_000_000;
export const MAX_IMAGE_SIDE=4096;
export type RasterMime='image/png'|'image/jpeg'|'image/webp';
export type RasterInfo={mime:RasterMime;width:number;height:number};
export function rasterMime(value:unknown):value is RasterMime{return value==='image/png'||value==='image/jpeg'||value==='image/webp';}
function dimensions(mime:RasterMime,w:number,h:number):RasterInfo|null{
 return Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w<=MAX_IMAGE_SIDE&&h<=MAX_IMAGE_SIDE&&w*h<=16_777_216?{mime,width:w,height:h}:null;
}
export function inspectRaster(a:Uint8Array):RasterInfo|null{
 const n=a.byteLength;if(n<24||n>MAX_IMAGE_BYTES)return null;
 const v=new DataView(a.buffer,a.byteOffset,n);
 const ascii=(i:number,s:string)=>i+s.length<=n&&Array.from(s).every((c,k)=>a[i+k]===c.charCodeAt(0));
 // PNG: inspect container framing, require IHDR and IDAT and terminal IEND. Reject APNG and invalid chunk lengths.
 if(n>=45&&[137,80,78,71,13,10,26,10].every((b,i)=>a[i]===b)){
  if(v.getUint32(8)!==13||!ascii(12,'IHDR'))return null;
  const info=dimensions('image/png',v.getUint32(16),v.getUint32(20));
  if(!info)return null;
  let pos=8,seenData=false,steps=0;
  while(pos+12<=n&&++steps<=4096){
   const len=v.getUint32(pos);if(len>n-pos-12)return null;
   if(ascii(pos+4,'acTL')||ascii(pos+4,'fcTL')||ascii(pos+4,'fdAT'))return null;
   if(ascii(pos+4,'IDAT'))seenData=true;
   if(ascii(pos+4,'IEND'))return len===0&&seenData&&pos+12===n?info:null;
   pos+=12+len;
  }
  return null;
 }
 // JPEG: identify a supported SOF, scan bounded marker headers and require SOS and final EOI.
 if(a[0]===255&&a[1]===216&&a[n-2]===255&&a[n-1]===217){
  let pos=2,info:RasterInfo|null=null,steps=0;
  while(pos+4<=n&&++steps<=4096){
   if(a[pos++]!==255)return null;
   while(pos<n&&a[pos]===255)pos++;
   if(pos+3>n)return null;
   const marker=a[pos++];if(marker===0||marker===216||marker===217||marker===1||(marker>=208&&marker<=215))return null;
   const len=v.getUint16(pos);if(len<2||pos+len>n)return null;
   if(marker===192||marker===193||marker===194){
    if(len<8||info)return null;
    info=dimensions('image/jpeg',v.getUint16(pos+5),v.getUint16(pos+3));if(!info)return null;
   }
   if(marker===218)return info&&len>=6&&pos+len<n-2?info:null;
   pos+=len;
  }
  return null;
 }
 // WebP: require exact RIFF length, inspect the single image payload, reject animation.
 if(n>=30&&ascii(0,'RIFF')&&ascii(8,'WEBP')&&v.getUint32(4,true)===n-8){
  let pos=12,canvas:RasterInfo|null=null,frame:RasterInfo|null=null,steps=0;
  while(pos+8<=n&&++steps<=1024){
   const len=v.getUint32(pos+4,true),s=pos+8,next=s+len+(len&1);if(next>n)return null;
   if(ascii(pos,'ANIM')||ascii(pos,'ANMF'))return null;
   if(ascii(pos,'VP8X')){
    if(pos!==12||len!==10||(a[s]&2))return null;
    canvas=dimensions('image/webp',1+a[s+4]+a[s+5]*256+a[s+6]*65536,1+a[s+7]+a[s+8]*256+a[s+9]*65536);if(!canvas)return null;
   }
   if(ascii(pos,'VP8 ')){
    if(frame||len<10||(a[s]&1)||a[s+3]!==157||a[s+4]!==1||a[s+5]!==42)return null;
    frame=dimensions('image/webp',v.getUint16(s+6,true)&16383,v.getUint16(s+8,true)&16383);if(!frame)return null;
   }
   if(ascii(pos,'VP8L')){
    if(frame||len<5||a[s]!==47)return null;
    const bits=v.getUint32(s+1,true);if(bits>>>29)return null;
    frame=dimensions('image/webp',(bits&16383)+1,((bits>>>14)&16383)+1);if(!frame)return null;
   }
   pos=next;
  }
  return pos===n&&frame&&(!canvas||(canvas.width===frame.width&&canvas.height===frame.height))?frame:null;
 }
 return null;
}
// Only inline raster uploads are buffered; ordinary attachments remain streaming.
export async function readRaster(stream:ReadableStream<Uint8Array>,bytes:number):Promise<{data:Uint8Array;info:RasterInfo}|null>{
 if(!Number.isSafeInteger(bytes)||bytes<24||bytes>MAX_IMAGE_BYTES)return null;
 const reader=stream.getReader(),data=new Uint8Array(bytes);
 const signal=AbortSignal.timeout(30000),stop=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',stop,{once:true});
 let offset=0;
 try{
  while(true){const r=await reader.read();if(r.done)break;if(r.value.byteLength>bytes-offset){await reader.cancel();return null;}data.set(r.value,offset);offset+=r.value.byteLength;}
  if(signal.aborted||offset!==bytes)return null;
  const info=inspectRaster(data);return info?{data,info}:null;
 }catch{return null;}finally{signal.removeEventListener('abort',stop);reader.releaseLock();}
}
export const mediaPath=(post:number,id:number)=>'/media/'+post+'/'+id;
export const postImagesSql="SELECT id,name,image_mime FROM attachments WHERE post_id=? AND state='active' AND image_mime IS NOT NULL AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id) ORDER BY id LIMIT 10";
export type PostImageRow={id:number;name:string;image_mime:RasterMime};
export async function postImages(db:D1Database,post:number){return (await db.prepare(postImagesSql).bind(post).all<PostImageRow>()).results;}
