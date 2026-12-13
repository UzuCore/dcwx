import {PHOTO_BYTES} from './profile-photo.ts';
import {inspectRaster} from './images.ts';

// Only the signed Google ID token may supply a picture URL. Never fetch an
// arbitrary user URL, follow redirects, forward credentials or hotlink it.
export function googlePicture(value:unknown):string|undefined{
 if(typeof value!=='string'||value.length>500)return;
 try{const u=new URL(value);if(u.protocol!=='https:'||!/^lh[3-6]\.googleusercontent\.com$/.test(u.hostname)||u.port||u.username||u.password||u.search||u.hash||!/^\/[A-Za-z0-9/_=.-]+$/.test(u.pathname)||u.pathname==='/')return;return u.href;}catch{return;}
}
export async function fetchGooglePhoto(picture:unknown,fetcher:typeof fetch=fetch){
 const url=googlePicture(picture);if(!url)return null;
 const signal=AbortSignal.timeout(4000);
 const r=await fetcher(url,{method:'GET',redirect:'manual',signal,headers:{Accept:'image/jpeg,image/png,image/webp'}});
 const length=r.headers.get('Content-Length');
 if(!r.ok||!r.body||(length!==null&&(!/^\d+$/.test(length)||Number(length)>PHOTO_BYTES))){await r.body?.cancel().catch(()=>{});return null;}
 const reader=r.body.getReader(),data=new Uint8Array(PHOTO_BYTES);let size=0;
 try{for(;;){const chunk=await reader.read();if(chunk.done)break;if(size+chunk.value.length>PHOTO_BYTES){await reader.cancel();return null;}data.set(chunk.value,size);size+=chunk.value.length;}}
 finally{reader.releaseLock();}
 const bytes=data.subarray(0,size),info=inspectRaster(bytes);
 if(!info||info.width>256||info.height>256||r.headers.get('Content-Type')?.split(';')[0].trim()!==info.mime)return null;
 return {data:btoa(String.fromCharCode(...bytes)),bytes:size,mime:info.mime};
}
// A member's explicit upload or deletion always wins, including a concurrent
// request. Missing/failed photos never prevent successful authentication.
const eligible="u.active=1 AND u.withdrawn_at IS NULL AND u.profile_photo_auto_disabled=0 AND NOT EXISTS(SELECT 1 FROM profile_photos p WHERE p.user_id=u.id) AND (SELECT photo_count FROM profile_photo_quota WHERE id=1)<512 AND EXISTS(SELECT 1 FROM social_accounts s WHERE s.user_id=u.id AND s.subject_hash=?)";
export async function tryGooglePhoto(db:D1Database,id:number,identity:{subjectHash:string;picture?:string},fetcher:typeof fetch=fetch){
 if(!googlePicture(identity.picture)||!/^[a-f0-9]{64}$/.test(identity.subjectHash)||!Number.isSafeInteger(id)||id<=0)return false;
 try{
  if(!await db.prepare("SELECT 1 FROM users u WHERE u.id=? AND "+eligible).bind(id,identity.subjectHash).first())return false;
  const photo=await fetchGooglePhoto(identity.picture,fetcher);if(!photo)return false;
  return !!await db.prepare("INSERT INTO profile_photos(user_id,data_base64,bytes,mime) SELECT u.id,?,?,? FROM users u WHERE u.id=? AND "+eligible+" ON CONFLICT(user_id) DO NOTHING RETURNING user_id").bind(photo.data,photo.bytes,photo.mime,id,identity.subjectHash).first();
 }catch{return false;}
}
