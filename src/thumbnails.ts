import {decodeStaticWebp} from './profile-photo.ts';
import {publicGroup} from './group-access.ts';
export const THUMBNAIL_BYTES=16384,THUMBNAIL_COUNT=512,THUMBNAIL_SIDE=384;
// Legacy derivatives stay readable; the bounded new variants can use
// progressively smaller square sizes when a complex image hits the byte cap.
export const decodeThumbnail=(value:string)=>decodeStaticWebp(value,THUMBNAIL_SIDE,THUMBNAIL_SIDE,THUMBNAIL_BYTES,[320,256,128]);
export const thumbnailPath=(post:number,attachment:number)=>'/thumbnail/'+post+'/'+attachment;
const publicGallery=publicGroup()+" AND a.state='active' AND a.image_mime IN ('image/png','image/jpeg','image/webp') AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.skin='gallery' AND b.gallery_preview=1 AND b.list_level=0 AND b.read_level=0 AND ((b.read_cost=0 AND b.download_cost=0) OR (SELECT value FROM settings WHERE key='points_enabled')='0')";
export const thumbnailReadSql="SELECT t.data_base64,t.bytes FROM attachment_thumbnails t JOIN attachments a ON a.id=t.attachment_id JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id WHERE a.id=? AND p.id=? AND "+publicGallery;
export const thumbnailPutSql="INSERT INTO attachment_thumbnails(attachment_id,data_base64,bytes) SELECT a.id,?,? FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=a.uploader_id WHERE a.id=? AND p.id=? AND b.slug=? AND a.uploader_id=? AND u.active=1 AND (u.role='admin' OR (p.author_id=u.id AND u.level>=b.write_level AND u.level>=b.upload_level)) AND "+publicGallery+" AND NOT EXISTS(SELECT 1 FROM attachment_thumbnails t WHERE t.attachment_id=a.id) RETURNING attachment_id";
// Derivatives are explicitly public; original media retain download gating.
const galleryCandidates=" FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id LEFT JOIN attachment_thumbnails t ON t.attachment_id=a.id WHERE ";
const galleryGate=publicGallery+" AND (t.attachment_id IS NOT NULL OR (b.download_level=0 AND a.bytes<=128000))";
export const galleryPreviewSql="WITH candidates AS MATERIALIZED (SELECT a.id,a.post_id,CASE WHEN t.attachment_id IS NULL THEN 0 ELSE 1 END AS thumbnail"+galleryCandidates+"a.post_id IN (SELECT value FROM json_each(?)) AND "+galleryGate+"), ranked AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY post_id ORDER BY thumbnail DESC,id) AS n FROM candidates) SELECT id,post_id,thumbnail FROM ranked WHERE n=1";
// Limit the list first, then choose at most one public preview for each page
// row in the same D1 statement. The identical gate rechecks current policy.
// Both SQL arguments are internal board-list SQL, never request strings.
export function galleryPageQuery(listSql:string,order:string,conditional=false){
 return "WITH gallery_page AS MATERIALIZED ("+listSql+") SELECT page.*, "+(conditional?"CASE WHEN page.gallery_enabled=1 THEN ":"")+"(SELECT json_object('id',a.id,'thumbnail',CASE WHEN t.attachment_id IS NULL THEN 0 ELSE 1 END)"+galleryCandidates+"a.post_id=page.id AND "+galleryGate+" ORDER BY t.attachment_id IS NOT NULL DESC,a.id LIMIT 1)"+(conditional?" END":"")+" AS gallery_preview_json FROM gallery_page page ORDER BY "+order.replaceAll('p.','page.');
}
export function publicGalleryEnabled(b:{enabled:number;skin:string;gallery_preview:number;list_level:number;read_level:number;download_level:number;read_cost:number;download_cost:number},points:boolean){
 return b.enabled===1&&b.skin==='gallery'&&b.gallery_preview===1&&b.list_level===0&&b.read_level===0&&(!points||(b.read_cost===0&&b.download_cost===0));
}
