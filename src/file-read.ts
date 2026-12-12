import {accessGate} from './access-points.ts';
import {groupGate} from './group-access.ts';

// The caller must first authorize the current post and reserve one R2
// operation. HEAD needs only object metadata, not an opened byte stream.
// On GET, retain streaming and cancel a mismatched object's body promptly.
export async function readStoredFile(bucket:R2Bucket,key:string,bytes:number,head:boolean,mime?:string){
 if(head){
  const object=await bucket.head(key);
  return object&&object.size===bytes&&(mime===undefined||object.httpMetadata?.contentType===mime)?{body:null}:null;
 }
 const object=await bucket.get(key);
 if(!object)return null;
 if(object.size!==bytes||(mime!==undefined&&object.httpMetadata?.contentType!==mime)){
  await object.body.cancel().catch(()=>{});return null;
 }
 return {body:object.body};
}

export type DownloadRow={
 failure:'board'|'post'|'download'|'file'|null;
 id:number|null;post_id:number|null;object_key:string|null;
 name:string|null;bytes:number|null;count_download:number;
};
// Use a single current-policy snapshot. Never fetch or project post body,
// author profile, credentials or inaccessible file metadata for a download.
// Keep the original route's board/post/point/file error distinctions.
export const downloadReadSql=`WITH actor AS (SELECT ? AS uid,? AS admin,? AS lvl)
 SELECT CASE WHEN b.id IS NULL THEN 'board'
 WHEN p.id IS NULL THEN 'post'
 WHEN NOT ${accessGate('download')} THEN 'download'
 WHEN a.id IS NULL THEN 'file' END AS failure,
 a.id,a.post_id,a.object_key,a.name,a.bytes,
 CASE WHEN a.id IS NOT NULL AND p.secret=0 AND b.list_level=0 AND b.read_level=0 AND b.download_level=0 AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=a.id)
 AND (SELECT value FROM settings WHERE key='download_counts_enabled')='1' THEN 1 ELSE 0 END AS count_download
 FROM actor
 LEFT JOIN boards b ON b.slug=? AND (b.enabled=1 OR actor.admin=1)
 AND b.list_level<=actor.lvl AND b.read_level<=actor.lvl AND b.download_level<=actor.lvl AND ${groupGate()}
 LEFT JOIN posts p ON p.board_id=b.id AND p.id=? AND p.deleted=0
 AND (actor.admin=1 OR p.secret=0 OR p.author_id=actor.uid) AND ${accessGate('read')}
 LEFT JOIN attachments a ON a.id=? AND a.post_id=p.id AND a.state='active' AND ${accessGate('download')}`;
