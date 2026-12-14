import {inspectRaster} from './images.ts';
import {escapeHtml as e} from './security.ts';
export const PHOTO_BYTES=32768,PHOTO_SIDE=128,PHOTO_COUNT=512;
export const decodePhoto=(value:string)=>decodeStaticWebp(value,PHOTO_SIDE,PHOTO_SIDE,PHOTO_BYTES);
// Use the native typed-array codec when present. Keep identical canonical
// encoding and size checks, including on runtimes with only atob/btoa.
function decodeCanonicalBase64(value:string,maxBytes:number):Uint8Array<ArrayBuffer>|null{
 if(value.length<32||value.length>4*Math.ceil(maxBytes/3)||value.length%4!==0||!/^([A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))return null;
 const padding=value.endsWith('==')?2:value.endsWith('=')?1:0;
 const bytes=value.length/4*3-padding;
 if(bytes>maxBytes)return null;
 // A strict alphabet and length leave only the final unused bits to check.
 // Reject non-canonical aliases before decoding, without a full re-encode.
 if(padding){const last='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(value[value.length-padding-1]);if(last<0||(last&(padding===2?15:3)))return null;}
 try{
  const ctor=Uint8Array as typeof Uint8Array & {fromBase64?:(s:string)=>Uint8Array<ArrayBuffer>};
  if(ctor.fromBase64){const data=ctor.fromBase64(value);return data.length===bytes?data:null;}
  const binary=atob(value);if(binary.length!==bytes)return null;
  const data=new Uint8Array(bytes);for(let i=0;i<bytes;i++)data[i]=binary.charCodeAt(i);
  return data;
 }catch{return null;}
}
export function decodeStaticWebp(value:string,width:number,height:number,maxBytes:number,alternateSquareSides:readonly number[]=[]){
 const data=decodeCanonicalBase64(value,maxBytes);if(!data)return null;
 try{
  const info=inspectRaster(data);
  if(!info||info.mime!=='image/webp'||!((info.width===width&&info.height===height)||(info.width===info.height&&alternateSquareSides.includes(info.width))))return null;
  // Only static WebP image chunks, no EXIF/XMP/ICC or other ancillary payloads.
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  for(let pos=12;pos+8<=data.length;){
   const kind=String.fromCharCode(...data.subarray(pos,pos+4)),len=view.getUint32(pos+4,true);
   if(!['VP8X','VP8 ','VP8L','ALPH'].includes(kind)||pos+8+len+(len&1)>data.length||(kind==='VP8X'&&(data[pos+8]&~16)))return null;
   pos+=8+len+(len&1);
  }
  return data;
 }catch{return null;}
}
export const photoPutSql="INSERT INTO profile_photos(user_id,data_base64,bytes) SELECT id,?,? FROM users WHERE id=? AND active=1 AND withdrawn_at IS NULL ON CONFLICT(user_id) DO UPDATE SET data_base64=excluded.data_base64,bytes=excluded.bytes,mime='image/webp',updated_at=unixepoch() RETURNING user_id";
export const photoReadSql="SELECT p.data_base64,p.bytes,p.mime FROM profile_photos p JOIN users u ON u.id=p.user_id WHERE p.user_id=? AND u.active=1 AND u.withdrawn_at IS NULL AND (u.profile_public=1 OR u.id=?)";
export function photoMarkup(id:number){return '<img class="profile-photo" width="96" height="96" src="/profile-photo/'+e(id)+'" alt="프로필 사진" decoding="async">';}
export const authorPhotoKindSql="COALESCE((SELECT kind FROM public_author_photos f WHERE f.user_id=u.id),0) AS photo_kind";
export const historicalIconSql="SELECT p.icon_base64 AS data_base64,p.icon_bytes AS bytes,'image/webp' AS mime FROM legacy_profile_photos p JOIN public_author_photos f ON f.user_id=p.user_id AND f.kind=2 WHERE p.user_id=?";
export const anonymousAvatar=(size=20)=>'<svg class="author-avatar anonymous-avatar" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="8.1" r="4" fill="currentColor"/><path d="M3.5 22v-2a8.5 8.5 0 0 1 17 0v2Z" fill="currentColor"/></svg>';
export function avatarMarkup(id:number,kind:number,size=20){return id>0&&(kind===1||kind===2)?'<img class="author-avatar" width="'+size+'" height="'+size+'" src="'+(kind===2?'/legacy-author-photo/':'/profile-photo/')+e(id)+'" alt="" decoding="async"'+(size===20?' loading="lazy"':'')+'>':anonymousAvatar(size);}
export function decodeStoredPhoto(value:string,mime:string){
 // The legacy read path intentionally permits validated static raster images
 // up to 256px. A valid strict 128px WebP is a subset, so decode only once.
 const data=decodeCanonicalBase64(value,PHOTO_BYTES);if(!data)return null;
 try{const info=inspectRaster(data);return info&&info.mime===mime&&info.width<=256&&info.height<=256?data:null;}catch{return null;}
}
// Private HTML carries the signed-in member's validated small photo, so
// navigating to another page needs no second image request or async decode.
export function accountAvatarMarkup(value?:string|null,mime?:string|null){
 return value&&mime&&decodeStoredPhoto(value,mime)?'<img class="author-avatar" width="26" height="26" src="data:'+mime+';base64,'+value+'" alt="" decoding="sync">':'';
}
