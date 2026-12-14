import {escapeHtml as e} from './security.ts';
import {renderBody} from './editor.ts';
import {rasterMime} from './images.ts';
import {restoreLegacyPresentation,type LegacySourceBody} from './legacy-presentation.ts';
import {groupGate} from './group-access.ts';
import {accessGate} from './access-points.ts';
import {neighborIdSql} from './post-neighbors.ts';
// Complete historical media are intentionally available only to a current
// administrator, on a still-held archive. Never accept a user-provided R2 key.
export const archiveMediaGate="JOIN legacy_complete_receipts r ON r.source=m.source JOIN legacy_import_batches x ON x.source=r.source JOIN legacy_review_service_stages s ON s.source=x.source JOIN posts p ON p.id=m.post_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id AND g.id=x.group_id JOIN users actor ON actor.id=? AND actor.active=1 AND actor.role='admin' AND actor.withdrawn_at IS NULL WHERE x.complete_archive=1 AND p.deleted=0 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=g.id) AND EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.external_id=m.source_post AND i.target_id=p.id)";
// Keep the original source category. An ordinary uploaded PNG is a file,
// whereas a source editor image is part of the post, never a file-list entry.
const imageMime="CASE WHEN m.kind='image' AND m.status='copied_hash_verified' THEN CASE json_extract(m.reference_json,'$.signature') WHEN 'png' THEN 'image/png' WHEN 'jpeg' THEN 'image/jpeg' WHEN 'webp' THEN 'image/webp' END END";
const mediaFields="m.id,m.kind,m.ordinal,m.status,m.name,m.bytes,m.object_key IS NOT NULL AS available,CASE WHEN m.kind='image' THEN json_extract(m.reference_json,'$.alt') END AS alt,CASE WHEN m.kind='image' THEN json_extract(m.reference_json,'$.source_url_sha256') END AS source_url_sha256,"+imageMime+" AS image_mime,(SELECT a.id FROM legacy_service_image_bindings l JOIN attachments a ON a.id=l.attachment_id AND a.state='active' WHERE m.kind='image' AND l.source=m.source AND l.post_id=m.post_id AND l.ordinal=m.ordinal AND l.object_key=m.object_key AND a.post_id=m.post_id AND a.object_key=m.object_key) AS inline_id";
export const archiveMediaListSql="SELECT "+mediaFields+" FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? ORDER BY m.kind,m.ordinal,m.id LIMIT 2100";
export const archiveMediaGetSql="SELECT m.name,m.bytes,m.object_key FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? AND m.id=? AND m.object_key IS NOT NULL AND (EXISTS(SELECT 1 FROM legacy_complete_objects o WHERE o.source=m.source AND o.object_key=m.object_key AND o.sha256=m.sha256 AND o.bytes=m.bytes) OR EXISTS(SELECT 1 FROM legacy_attachment_intake f WHERE f.source=m.source AND f.object_key=m.object_key AND f.sha256=m.sha256 AND f.bytes=m.bytes AND f.state='verified') OR EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=m.source AND a.object_key=m.object_key AND q.sha256=m.sha256 AND a.bytes=m.bytes AND a.state='active'))";
export type ArchiveMediaRow={id:number;kind:'file'|'image';ordinal:number;status:string;name:string;bytes:number|null;available:number;alt:string|null;image_mime:string|null;inline_id:number|null;source_url_sha256?:string|null;description?:string;hidden?:number};
// Separate read-only publication gate. It does not make an archived board
// writable or change the protected original board/group/account permissions.
const publicationJoin="JOIN legacy_service_board_policies bp ON bp.board_id=b.id JOIN legacy_archive_publications pub ON pub.source=bp.source AND pub.active=1 JOIN legacy_complete_receipts cr ON cr.source=pub.source AND cr.content_sha256=pub.content_sha256 AND cr.media_sha256=pub.media_sha256 JOIN legacy_review_service_stages st ON st.source=pub.source AND st.board_policy_sha256=pub.board_policy_sha256 JOIN legacy_import_batches bx ON bx.source=pub.source AND bx.group_id=b.group_id AND bx.complete_archive=1 JOIN board_groups bg ON bg.id=bx.group_id AND bg.members_only=1";
const policy=(k:string)=>"json_extract(bp.policy_json,'$."+k+"')";
const held="NOT EXISTS(SELECT 1 FROM legacy_live_releases lr WHERE lr.source=bx.source) AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0 AND NOT EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=bg.id) AND "+policy('bo_device')+"='both' AND "+policy('gr_device')+"='both' AND "+policy('gr_use_access')+"=0 AND "+policy('bo_use_cert')+"='' AND "+policy('bo_read_point')+"=0";
const readGate=(lvl:string)=>held+" AND "+policy('bo_list_level')+"<="+lvl+" AND "+policy('bo_read_level')+"<="+lvl;
const downloadGate=(lvl:string)=>policy('bo_download_level')+"<="+lvl+" AND "+policy('bo_download_point')+"=0";
export const publishedArchiveNav=(boardAlias:string,levelSql:string)=>"EXISTS(SELECT 1 FROM boards b "+publicationJoin+" WHERE b.id="+boardAlias+".id AND "+readGate(levelSql)+")";
// All secret threads (including those containing secret comments) stay private.
const publishedPostJoin=" JOIN posts p ON p.board_id=b.id AND p.deleted=0 AND p.secret=0 JOIN legacy_complete_records pr ON pr.source=bx.source AND pr.kind='post' AND pr.target_id=p.id AND pr.post_id=p.id AND pr.original_secret=0 JOIN users u ON u.id=p.author_id ";
const postGate=readGate('actor.lvl')+" AND NOT EXISTS(SELECT 1 FROM legacy_complete_records sr WHERE sr.source=bx.source AND sr.post_id=p.id AND sr.original_secret=1)";
// Used by bounded normal discovery/search queries. Identifiers are fixed
// application expressions, never request input. Restrict to released boards
// and the exact nonsecret original post, including its comment secrecy.
export const publishedArchivePostGate=(postAlias:string,boardAlias:string,levelSql:string)=>"("+boardAlias+".enabled=0 AND "+postAlias+".secret=0 AND EXISTS(SELECT 1 FROM boards b "+publicationJoin+" WHERE b.id="+postAlias+".board_id AND "+readGate(levelSql)+" AND EXISTS(SELECT 1 FROM legacy_complete_records pr WHERE pr.source=bx.source AND pr.kind='post' AND pr.target_id="+postAlias+".id AND pr.post_id="+postAlias+".id AND pr.original_secret=0) AND NOT EXISTS(SELECT 1 FROM legacy_complete_records sr WHERE sr.source=bx.source AND sr.post_id="+postAlias+".id AND sr.original_secret=1)))";
const actor="WITH actor AS (SELECT ? AS lvl) ";
export const archiveBoardReadSql=actor+"SELECT b.id,b.slug,b.name,b.skin,b.page_size,"+policy('bo_download_level')+" AS download_level,"+policy('bo_download_point')+" AS download_cost FROM boards b "+publicationJoin+" CROSS JOIN actor WHERE b.slug=? AND "+readGate('actor.lvl');
const archiveListPrefix=actor+"SELECT p.id,p.title,p.pinned,p.created_at,p.comment_count,p.good_count,u.display_name FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE b.id=? AND "+postGate;
// The held read-only archive has its own publication gates, including
// original secret comments. Never reuse the broader live-board counters.
export const archivePostTotalSql=actor+"SELECT COUNT(*) AS total FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE b.id=? AND "+postGate;
const archiveNoticeOrder="p.pinned DESC,CASE WHEN p.pinned=1 THEN COALESCE((SELECT CAST(j.key AS INTEGER) FROM json_each(bp.notice_json) j WHERE j.value=pr.external_id),2147483647) ELSE 0 END,";
// Gnuboard's thread number is negative for newer posts; preserve its original
// ordering and reply path rather than the lexicographically assigned import ID.
const archiveRecentOrder="CAST(json_extract(pr.metadata_json,'$.source_thread_number') AS INTEGER),json_extract(pr.metadata_json,'$.source_reply_path'),p.created_at DESC,p.id DESC";
export type ArchiveListMode='all'|'title'|'body'|'author';
export function archivePostListQuery(mode:ArchiveListMode='title',order:'latest'|'comments'='latest'){
 const column=mode==='author'?'u.display_name':mode==='body'?'p.body':'p.title';
 const match=mode==='all'?"(p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\')":column+" LIKE ? ESCAPE '\\'";
 return archiveListPrefix+" AND (?='' OR "+match+") ORDER BY "+archiveNoticeOrder+(order==='comments'?'p.comment_count DESC,':'')+archiveRecentOrder+" LIMIT ? OFFSET ?";
}
export const archivePostListSql=archivePostListQuery();
const archiveNeighborGate="n.secret=0 AND EXISTS(SELECT 1 FROM legacy_complete_records nr WHERE nr.source=bx.source AND nr.kind='post' AND nr.target_id=n.id AND nr.post_id=n.id AND nr.original_secret=0) AND NOT EXISTS(SELECT 1 FROM legacy_complete_records nr WHERE nr.source=bx.source AND nr.post_id=n.id AND nr.original_secret=1)";
export const archivePostReadSql=actor+"SELECT p.id,p.title,p.body,p.body_html,pr.source_body,json_extract(pr.metadata_json,'$.source_format') AS source_format,p.created_at,p.comment_count,u.display_name,CASE WHEN "+downloadGate('actor.lvl')+" THEN 1 ELSE 0 END AS download_allowed,"+neighborIdSql(true,true,archiveNeighborGate)+" AS previous_id,"+neighborIdSql(false,true,archiveNeighborGate)+" AS next_id FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE b.slug=? AND p.id=? AND "+postGate;
export const archiveAdminSourceSql="SELECT r.source_body,json_extract(r.metadata_json,'$.source_format') AS source_format FROM legacy_complete_records r JOIN legacy_import_batches x ON x.source=r.source AND x.complete_archive=1 JOIN legacy_complete_receipts cr ON cr.source=x.source JOIN posts p ON p.id=r.post_id AND p.id=r.target_id JOIN boards b ON b.id=p.board_id AND b.group_id=x.group_id JOIN board_groups g ON g.id=b.group_id AND g.members_only=1 JOIN users a ON a.id=? AND a.active=1 AND a.role='admin' AND a.withdrawn_at IS NULL WHERE r.kind='post' AND p.id=? AND p.deleted=0 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.upload_count=0";
export const archiveSourceBoardSql=actor+"SELECT b.slug FROM boards b "+publicationJoin+" CROSS JOIN actor WHERE bp.source_board=? AND bp.source='dcwx-org-selected' AND "+readGate('actor.lvl');
export const archiveSourcePostSql=actor+"SELECT b.slug,p.id FROM boards b "+publicationJoin+publishedPostJoin+"CROSS JOIN actor WHERE bp.source_board=? AND bp.source='dcwx-org-selected' AND pr.external_id=? AND "+postGate;
// Operator inventory: aggregate counts only. Never project source bodies,
// member identities, private media names, hashes or object keys.
const verifiedObject="(EXISTS(SELECT 1 FROM legacy_complete_objects o WHERE o.source=m.source AND o.object_key=m.object_key AND o.sha256=m.sha256 AND o.bytes=m.bytes) OR EXISTS(SELECT 1 FROM legacy_attachment_intake f WHERE f.source=m.source AND f.object_key=m.object_key AND f.sha256=m.sha256 AND f.bytes=m.bytes AND f.state='verified') OR EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements q ON q.source=l.source AND q.source_post=l.source_post AND q.ordinal=l.ordinal JOIN attachments a ON a.id=l.attachment_id WHERE l.source=m.source AND a.object_key=m.object_key AND q.sha256=m.sha256 AND a.bytes=m.bytes AND a.state='active'))";
export const archivePublicMediaSql=actor+"SELECT m.name,m.bytes,m.object_key FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE b.slug=? AND p.id=? AND m.id=? AND m.object_key IS NOT NULL AND "+postGate+" AND "+downloadGate('actor.lvl')+" AND "+verifiedObject;
// The original editor image is read with the post, not with the file-download
// permission. File routes retain their independent original download gate.
export const archivePublicImageSql=actor+"SELECT a.object_key,a.bytes,a.image_mime FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_service_image_bindings l ON l.source=bx.source AND l.post_id=p.id JOIN attachments a ON a.id=l.attachment_id AND a.post_id=p.id AND a.state='active' CROSS JOIN actor WHERE p.id=? AND a.id=? AND "+postGate;
export const archivePublicPresentationSql=actor+"SELECT "+mediaFields+" FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE b.slug=? AND p.id=? AND "+postGate+" AND (m.kind='image' OR ("+downloadGate('actor.lvl')+")) ORDER BY m.kind,m.ordinal,m.id LIMIT 2100";
const bodyImageGate=" AND m.kind='image' AND m.status='copied_hash_verified' AND m.object_key IS NOT NULL AND ("+imageMime+") IS NOT NULL AND "+verifiedObject;
export const archivePublicBodyImageSql=actor+"SELECT m.object_key,m.bytes,"+imageMime+" AS image_mime FROM boards b "+publicationJoin+publishedPostJoin+"JOIN legacy_complete_media m ON m.source=bx.source AND m.post_id=p.id CROSS JOIN actor WHERE p.id=? AND m.id=? AND "+postGate+bodyImageGate;
export const archiveAdminBodyImageSql="SELECT m.object_key,m.bytes,"+imageMime+" AS image_mime FROM legacy_complete_media m "+archiveMediaGate+" AND p.id=? AND m.id=?"+bodyImageGate;
// Released boards use the real current board permissions, not the original
// read-only publication policy. The immutable historical receipts still bind
// each original post and media object; new content uses normal service routes.
const liveActor="WITH actor AS (SELECT ? AS uid,? AS admin,? AS lvl) ";
const liveJoin=" JOIN legacy_service_board_policies bp ON bp.board_id=b.id JOIN legacy_live_releases lr ON lr.source=bp.source JOIN legacy_complete_receipts cr ON cr.source=lr.source JOIN legacy_import_batches bx ON bx.source=lr.source AND bx.group_id=b.group_id AND bx.complete_archive=1 ";
const livePost=" JOIN posts p ON p.board_id=b.id AND p.deleted=0 JOIN legacy_complete_records pr ON pr.kind='post' AND pr.target_id=p.id AND pr.post_id=p.id JOIN legacy_live_releases lr ON lr.source=pr.source JOIN legacy_complete_receipts cr ON cr.source=lr.source JOIN legacy_import_batches bx ON bx.source=lr.source AND bx.complete_archive=1 LEFT JOIN legacy_live_post_moves mv ON mv.post_id=p.id AND mv.source=pr.source LEFT JOIN boards former ON former.id=mv.target_board_id JOIN boards origin ON origin.id=COALESCE(mv.source_board_id,(SELECT h.origin_board_id FROM legacy_bulk_post_moves h WHERE h.post_id=p.id ORDER BY h.previous_revision DESC LIMIT 1),b.id) AND origin.group_id=bx.group_id JOIN legacy_service_board_policies bp ON bp.source=pr.source AND bp.board_id=origin.id ";
const liveBoardGate="(actor.admin=1 OR (b.enabled=1 AND b.list_level<=actor.lvl AND b.read_level<=actor.lvl)) AND "+groupGate();
const liveRead=liveBoardGate+" AND (actor.admin=1 OR p.secret=0 OR p.author_id=actor.uid) AND "+accessGate('read');
const liveDownload="(actor.admin=1 OR b.download_level<=actor.lvl) AND "+accessGate('download');
const liveMediaFrom=" FROM boards b "+livePost+" JOIN legacy_complete_media m ON m.source=lr.source AND m.post_id=p.id CROSS JOIN actor WHERE ";
const liveFileVisible="NOT EXISTS(SELECT 1 FROM legacy_file_edits f WHERE f.media_id=m.id AND f.hidden=1)";
export const liveArchivePresentationSql=liveActor+"SELECT "+mediaFields+",COALESCE((SELECT f.description FROM legacy_file_edits f WHERE f.media_id=m.id),'') AS description,COALESCE((SELECT f.hidden FROM legacy_file_edits f WHERE f.media_id=m.id),0) AS hidden"+liveMediaFrom+"b.slug=? AND p.id=? AND "+liveRead+" AND (m.kind='image' OR (("+liveDownload+") AND ("+liveFileVisible+" OR actor.admin=1 OR (p.author_id=actor.uid AND b.write_level<=actor.lvl)))) ORDER BY m.kind,m.ordinal,m.id LIMIT 2100";
export const liveArchiveSourceSql=liveActor+"SELECT pr.source_body,json_extract(pr.metadata_json,'$.source_format') AS source_format FROM boards b "+livePost+" CROSS JOIN actor WHERE b.slug=? AND p.id=? AND "+liveRead+" AND NOT EXISTS(SELECT 1 FROM legacy_service_post_edits ed WHERE ed.post_id=p.id AND ed.body_changed=1)";
export const liveArchiveMediaSql=liveActor+"SELECT m.name,m.bytes,m.object_key"+liveMediaFrom+"? IN (SELECT b.slug UNION SELECT origin.slug UNION SELECT former.slug UNION SELECT prior.slug FROM legacy_bulk_post_moves h JOIN boards prior ON prior.id IN(h.from_board_id,h.to_board_id) WHERE h.post_id=p.id) AND p.id=? AND m.id=? AND m.kind='file' AND m.object_key IS NOT NULL AND "+liveRead+" AND "+liveDownload+" AND "+liveFileVisible+" AND "+verifiedObject;
export const legacyFileEditSql="INSERT INTO legacy_file_edits(media_id,actor_id,description,hidden) SELECT m.id,?, ?, ? FROM legacy_complete_media m JOIN legacy_live_releases lr ON lr.source=m.source WHERE m.id=? AND m.post_id=? AND m.kind='file' ON CONFLICT(media_id) DO UPDATE SET actor_id=excluded.actor_id,description=CASE WHEN ?=1 THEN excluded.description ELSE legacy_file_edits.description END,hidden=CASE WHEN ?=1 THEN excluded.hidden ELSE legacy_file_edits.hidden END,updated_at=unixepoch() RETURNING media_id";
export const liveArchiveBodyImageSql=liveActor+"SELECT m.object_key,m.bytes,"+imageMime+" AS image_mime"+liveMediaFrom+"p.id=? AND m.id=? AND "+liveRead+bodyImageGate;
export const liveArchiveInlineSql=liveActor+"SELECT a.object_key,a.bytes,a.image_mime FROM boards b "+livePost+" JOIN legacy_service_image_bindings l ON l.source=lr.source AND l.post_id=p.id JOIN attachments a ON a.id=l.attachment_id AND a.post_id=p.id AND a.state='active' CROSS JOIN actor WHERE p.id=? AND a.id=? AND "+liveRead;
export const liveArchiveSourceBoardSql=liveActor+"SELECT b.slug FROM boards b "+liveJoin+" CROSS JOIN actor WHERE bp.source_board=? AND bp.source='dcwx-org-selected' AND "+liveBoardGate;
export const liveArchiveSourcePostSql=liveActor+"SELECT b.slug,p.id FROM boards b "+livePost+" CROSS JOIN actor WHERE bp.source_board=? AND bp.source='dcwx-org-selected' AND pr.external_id=? AND "+liveRead;
export const liveArchiveAdminMediaSql=liveActor+"SELECT m.name,m.bytes,m.object_key"+liveMediaFrom+"actor.admin=1 AND p.id=? AND m.id=? AND m.object_key IS NOT NULL AND "+liveRead+" AND "+verifiedObject;
export const liveArchiveBoardSql="SELECT 1 AS live FROM legacy_service_board_policies bp JOIN legacy_live_releases lr ON lr.source=bp.source WHERE bp.board_id=?";
export const liveArchiveOriginalPostSql="SELECT 1 AS original FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.post_id=? AND r.target_id=r.post_id";
export const liveArchiveOriginalCommentIdsSql="SELECT r.target_id AS id FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='comment' AND r.post_id=?";
export const archiveFilesOnly=(rows:ArchiveMediaRow[])=>rows.filter(r=>r.kind==='file');
// Redirect only the exact moved thread and only under its current board and thread gates.
export const liveMovedPostSql=liveActor+"SELECT b.slug,p.id FROM boards b "+livePost+" CROSS JOIN actor WHERE (mv.post_id=p.id OR EXISTS(SELECT 1 FROM legacy_bulk_post_moves h WHERE h.post_id=p.id)) AND ? IN (SELECT origin.slug UNION SELECT former.slug UNION SELECT prior.slug FROM legacy_bulk_post_moves h JOIN boards prior ON prior.id IN(h.from_board_id,h.to_board_id) WHERE h.post_id=p.id) AND p.id=? AND "+liveRead;
export function renderArchiveBody(post:{id:number;body:string;body_html?:string|null},rows:ArchiveMediaRow[]){
 const images=rows.filter(r=>r.kind==='image').sort((a,b)=>a.ordinal-b.ordinal||a.id-b.id);
 const scope={postId:post.id,ids:new Set(images.flatMap(r=>r.inline_id!==null&&r.available?[r.inline_id]:[]))};
 const image=(r:ArchiveMediaRow)=>r.available&&rasterMime(r.image_mime)?'<img src="/archive-image/'+post.id+'/'+r.id+'" alt="'+e((r.alt||'본문 이미지').slice(0,160))+'" loading="lazy" decoding="async">':'';
 if(!post.body_html&&images.length){
  // The safe-text conversion uses [Image] for each source image. Only replace
  // sequential placeholders when the count and ordinals match exactly.
  const parts=post.body.split('[Image]');
  if(parts.length===images.length+1&&images.every((r,i)=>r.ordinal===i+1))return parts.map((s,i)=>e(s)+(i<images.length?image(images[i]):'')).join('');
 }
 const body=renderBody(post,scope);
 // Reviewed HTML already renders the bound images in their original places.
 // Only the unmatched historical images are restored in source order below.
 const unrendered=images.filter(r=>r.available&&rasterMime(r.image_mime)&&(r.inline_id===null||!body.includes('src="/media/'+post.id+'/'+r.inline_id+'"')));
 return body+(unrendered.length?'<div class="archive-body-images">'+unrendered.map(image).join('')+'</div>':'');
}
export async function renderArchivePresentation(post:{id:number;body:string;body_html?:string|null},rows:ArchiveMediaRow[],original?:LegacySourceBody|null){
 const restored=original?await restoreLegacyPresentation(post.id,original,rows):null;
 return restored??renderArchiveBody(post,rows);
}
export type PublishedArchiveBoard={id:number;slug:string;name:string;skin:string;page_size:number;download_level:number;download_cost:number};
export type PublishedArchivePost=LegacySourceBody & {id:number;title:string;body:string;body_html:string|null;created_at:number;comment_count:number;display_name:string;download_allowed:number;previous_id:number|null;next_id:number|null};
