import {accessGate} from './access-points.ts';
import {groupGate} from './group-access.ts';
import {authorPhotoKindSql} from './profile-photo.ts';

// A fixed selector lets the read-only detail route resolve the post and board
// in one D1 batch. Mutation routes retain the existing board-ID predicate.
export function postReadSql(selector:'id'|'slug',allowLocked=false){
 return "WITH actor AS (SELECT ? AS uid,? AS admin) SELECT p.*,EXISTS(SELECT 1 FROM legacy_complete_records lr WHERE lr.kind='post' AND lr.post_id=p.id AND lr.target_id=p.id) AS legacy_original,EXISTS(SELECT 1 FROM legacy_complete_records lr JOIN legacy_live_releases live ON live.source=lr.source WHERE lr.kind='post' AND lr.post_id=p.id AND lr.target_id=p.id) AS legacy_live,CASE WHEN p.author_id=-1 THEN p.guest_name ELSE u.display_name END AS display_name,u.profile_public*u.active AS profile_public,"+authorPhotoKindSql+",b.read_cost,b.download_cost,CASE WHEN "+accessGate('read')+" THEN 1 ELSE 0 END AS read_unlocked,CASE WHEN "+accessGate('download')+" THEN 1 ELSE 0 END AS download_unlocked FROM posts p JOIN users u ON u.id=p.author_id JOIN boards b ON b.id=p.board_id CROSS JOIN actor WHERE p.id=? AND "+(selector==='slug'?'b.slug=?':'p.board_id=?')+" AND p.deleted=0 AND (actor.admin=1 OR (b.enabled=1 AND b.list_level<=? AND b.read_level<=? AND (p.secret=0 OR p.author_id=actor.uid))) AND "+groupGate()+(allowLocked?'':' AND '+accessGate('read'));
}
