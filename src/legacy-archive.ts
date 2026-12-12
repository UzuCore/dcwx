import {escapeHtml as e} from './security.ts';
import {renderBody} from './editor.ts';
import {rasterMime} from './images.ts';
// Complete historical media are intentionally available only to a current
// administrator, on a still-held archive. Never accept a user-provided R2 key.
export const archiveMediaGate="JOIN legacy_complete_receipts r ON r.source=m.source JOIN legacy_import_batches x ON x.source=r.source JOIN legacy_review_service_stages s ON s.source=x.source JOIN posts p ON p.id=m.post_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id AND g.id=x.group_id JOIN users actor ON actor.id=? AND actor.active=1 AND actor.role='admin' AND actor.withdrawn_at IS NULL WHERE x.complete_archive=1 AND p.deleted=0 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=g.id) AND EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.external_id=m.source_post AND i.target_id=p.id)";
// Keep the original source category. An ordinary uploaded PNG is a file,
// whereas a source editor image is part of the post, never a file-list entry.
const imageMime="CASE WHEN m.kind='image' AND m.status='copied_hash_verified' THEN CASE json_extract(m.reference_json,'$.signature') WHEN 'png' THEN 'image/png' WHEN 'jpeg' THEN 'image/jpeg' WHEN 'webp' THEN 'image/webp' END END";
const mediaFields="m.id,m.kind,m.ordinal,m.status,m.name,m.bytes,m.object_key IS NOT NULL AS available,CASE WHEN m.kind='image' THEN json_extract(m.reference_json,'$.alt') END AS alt,"+imageMime+" AS image_mime,(SELECT a.id FROM legacy_service_image_bindings l JOIN attachments a ON a.id=l.attachment_id AND a.state='active' WHERE m.kind='image' AND l.source=m.source AND l.post_id=m.post_id AND l.ordinal=m.ordinal AND l.object_key=m.object_key AND a.post_id=m.post_id AND a.object_key=m.object_key) AS inline_id";
export const archiveMediaListSql="SELECT "+mediaFields+" FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? ORDER BY m.kind,m.ordinal,m.id LIMIT 2100";
export const archiveMediaGetSql="SELECT m.name,m.bytes,m.object_key FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? AND m.id=? AND m.object_key IS NOT NULL AND (EXISTS(SELECT 1 FROM legacy_complete_objects o WHERE o.source=m.source AND o.object_key=m.object_key AND o.sha256=m.sha256 AND o.bytes=m.bytes) OR EXISTS(SELECT 1 FROM legacy_attachment_intake f WHERE f.source=m.source AND f.object_key=m.object_key AND f.sha256=m.sha256 AND f.bytes=m.bytes AND f.state='verified') OR EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=m.source AND a.object_key=m.object_key AND q.sha256=m.sha256 AND a.bytes=m.bytes AND a.state='active'))";
export type ArchiveMediaRow={id:number;kind:'file'|'image';ordinal:number;status:string;name:string;bytes:number|null;available:number;alt:string|null;image_mime:string|null;inline_id:number|null};
// Separate read-only publication gate. It does not make an archived board
// writable or change the protected original board/group/account permissions.
const publicationJoin="JOIN legacy_service_board_policies bp ON bp.board_id=b.id JOIN legacy_archive_publications pub ON pub.source=bp.source AND pub.active=1 JOIN legacy_complete_receipts cr ON cr.source=pub.source AND cr.content_sha256=pub.content_sha256 AND cr.media_sha256=pub.media_sha256 JOIN legacy_review_service_stages st ON st.source=pub.source AND st.board_policy_sha256=pub.board_policy_sha256 JOIN legacy_import_batches bx ON bx.source=pub.source AND bx.group_id=b.group_id AND bx.complete_archive=1 JOIN board_groups bg ON bg.id=bx.group_id AND bg.members_only=1";
const policy=(k:string)=>"json_extract(bp.policy_json,'$."+k+"')";
const held="b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0 AND NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=bg.id) AND "+policy('bo_device')+"='both' AND "+policy('gr_device')+"='both' AND "+policy('gr_use_access')+"=0 AND "+policy('bo_use_cert')+"='' AND "+policy('bo_read_point')+"=0";
const readGate=(lvl:string)=>held+" AND "+policy('bo_list_level')+"<="+lvl+" AND "+policy('bo_read_level')+"<="+lvl;
const downloadGate=(lvl:string)=>policy('bo_download_level')+"<="+lvl+" AND "+policy('bo_download_point')+"=0";
export const publishedArchiveNav=(boardAlias:string,levelSql:string)=>"EXISTS(SELECT 1 FROM boards b "+publicationJoin+" WHERE b.id="+boardAlias+".id AND "+readGate(levelSql)+")";
// All secret threads (including those containing secret comments) stay private.
const publishedPostJoin=" JOIN posts p ON p.board_id=b.id AND p.deleted=0 AND p.secret=0 JOIN legacy_complete_records pr ON pr.source=bx.source AND pr.kind='post' AND pr.target_id=p.id AND pr.post_id=p.id AND pr.original_secret=0 JOIN users u ON u.id=p.author_id ";
const postGate=readGate('actor.lvl')+" AND NOT EXISTS(SELECT 1 FROM legacy_complete_records sr WHERE sr.source=bx.source AND sr.post_id=p.id AND sr.original_secret=1)";
const actor="WITH actor AS (SELECT ? AS lvl) ";
export const archiveBoardReadSql=actor+"SELECT b.id,b.slug,b.name,b.skin,b.page_size,"+policy('bo_download_level')+" AS download_level,"+policy('bo_download_point')+" AS download_cost FROM boards b "+publicationJoin+" CROSS JOIN actor WHERE b.slug=? AND "+readGate('actor.lvl');
export const archivePostListSql=actor+"SELECT p.id,p.title,p.pinned,p.created_at,p.comment_count,u.display_name FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE b.id=? AND "+postGate+" AND (?='' OR p.title LIKE ? ESCAPE '\\') ORDER BY p.pinned DESC,p.id DESC LIMIT ? OFFSET ?";
export const archivePostReadSql=actor+"SELECT p.id,p.title,p.body,p.body_html,p.created_at,p.comment_count,u.display_name,CASE WHEN "+downloadGate('actor.lvl')+" THEN 1 ELSE 0 END AS download_allowed FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE b.slug=? AND p.id=? AND "+postGate;
const verifiedObject="(EXISTS(SELECT 1 FROM legacy_complete_objects o WHERE o.source=m.source AND o.object_key=m.object_key AND o.sha256=m.sha256 AND o.bytes=m.bytes) OR EXISTS(SELECT 1 FROM legacy_attachment_intake f WHERE f.source=m.source AND f.object_key=m.object_key AND f.sha256=m.sha256 AND f.bytes=m.bytes AND f.state='verified') OR EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=m.source AND a.object_key=m.object_key AND q.sha256=m.sha256 AND a.bytes=m.bytes AND a.state='active'))";
export const archivePublicMediaSql=actor+"SELECT m.name,m.bytes,m.object_key FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE b.slug=? AND p.id=? AND m.id=? AND m.object_key IS NOT NULL AND "+postGate+" AND "+downloadGate('actor.lvl')+" AND "+verifiedObject;
// The original editor image is read with the post, not with the file-download
// permission. File routes retain their independent original download gate.
export const archivePublicImageSql=actor+"SELECT a.object_key,a.bytes,a.image_mime FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_service_image_bindings l ON l.source=bx.source AND l.post_id=p.id JOIN attachments a ON a.id=l.attachment_id AND a.post_id=p.id AND a.state='active' CROSS JOIN actor WHERE p.id=? AND a.id=? AND "+postGate;
export const archivePublicPresentationSql=actor+"SELECT "+mediaFields+" FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE b.slug=? AND p.id=? AND "+postGate+" AND (m.kind='image' OR ("+downloadGate('actor.lvl')+")) ORDER BY m.kind,m.ordinal,m.id LIMIT 2100";
const bodyImageGate=" AND m.kind='image' AND m.status='copied_hash_verified' AND m.object_key IS NOT NULL AND ("+imageMime+") IS NOT NULL AND "+verifiedObject;
export const archivePublicBodyImageSql=actor+"SELECT m.object_key,m.bytes,"+imageMime+" AS image_mime FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE p.id=? AND m.id=? AND "+postGate+bodyImageGate;
export const archiveAdminBodyImageSql="SELECT m.object_key,m.bytes,"+imageMime+" AS image_mime FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? AND m.id=?"+bodyImageGate;
export const archiveFilesOnly=(rows:ArchiveMediaRow[])=>rows.filter(r=>r.kind==='file');
export function renderArchiveBody(post:{id:number;body:string;body_html?:string|null},rows:ArchiveMediaRow[]){
 const images=rows.filter(r=>r.kind==='image').sort((a,b)=>a.ordinal-b.ordinal||a.id-b.id);
 const scope={postId:post.id,ids:new Set(images.flatMap(r=>r.inline_id!==null&&r.available?[r.inline_id]:[]))};
 const image=(r:ArchiveMediaRow)=>r.available&&rasterMime(r.image_mime)?'<img src="/archive-image/'+post.id+'/'+r.id+'" alt="'+e((r.alt||'본문 이미지').slice(0,160))+'" loading="lazy" decoding="async">':'<span class="muted">[본문 이미지 원본 미확보]</span>';
 if(!post.body_html&&images.length){
  // The safe-text conversion uses [Image] for each source image. Only replace
  // sequential placeholders when the count and ordinals match exactly.
  const parts=post.body.split('[Image]');
  if(parts.length===images.length+1&&images.every((r,i)=>r.ordinal===i+1))return parts.map((s,i)=>e(s)+(i<images.length?image(images[i]):'')).join('');
 }
 const body=renderBody(post,scope);
 // Reviewed HTML already renders the bound images in their original places.
 // Only the unmatched historical images are restored in source order below.
 const unrendered=images.filter(r=>r.inline_id===null||!body.includes('src="/media/'+post.id+'/'+r.inline_id+'"'));
 return body+(unrendered.length?'<div class="archive-body-images">'+unrendered.map(image).join('')+'</div>':'');
}
export type PublishedArchiveBoard={id:number;slug:string;name:string;skin:string;page_size:number;download_level:number;download_cost:number};
export type PublishedArchivePost={id:number;title:string;body:string;body_html:string|null;created_at:number;comment_count:number;display_name:string;download_allowed:number};
