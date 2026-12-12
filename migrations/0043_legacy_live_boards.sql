-- Promote the already verified archive boards to ordinary service boards.
-- Original receipts, historic posts, comments, accounts and R2 objects remain
-- preserved. Normal posts, attachments, and comments can coexist on the board.
CREATE TABLE legacy_live_releases (
 source TEXT PRIMARY KEY REFERENCES legacy_archive_publications(source),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE TRIGGER legacy_live_release_guard BEFORE INSERT ON legacy_live_releases
 WHEN NOT EXISTS(
  SELECT 1 FROM legacy_archive_publications p JOIN legacy_import_batches x ON x.source=p.source
  JOIN users u ON u.id=NEW.actor_id
  WHERE p.source=NEW.source AND p.active=1 AND x.complete_archive=1
  AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL
  AND x.board_count=(SELECT count(*) FROM legacy_service_board_policies WHERE source=x.source)
  AND x.board_count=(SELECT count(*) FROM boards WHERE group_id=x.group_id)
  AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=x.group_id)
  AND NOT EXISTS(SELECT 1 FROM legacy_service_board_policies bp JOIN boards b ON b.id=bp.board_id
   WHERE bp.source=x.source AND (b.group_id<>x.group_id OR b.enabled<>0
    OR b.list_level<>10 OR b.read_level<>10 OR b.write_level<>10 OR b.comment_level<>10
    OR b.download_level<>10 OR b.upload_count<>0 OR b.search_enabled<>0
    OR json_extract(bp.policy_json,'$.bo_device') IS NOT 'both'
    OR json_extract(bp.policy_json,'$.gr_device') IS NOT 'both'
    OR json_extract(bp.policy_json,'$.gr_use_access') IS NOT 0
    OR json_extract(bp.policy_json,'$.bo_use_cert') IS NOT ''
    OR json_extract(bp.policy_json,'$.bo_read_point') IS NOT 0
    OR json_extract(bp.policy_json,'$.bo_download_point') IS NOT 0
    OR json_extract(bp.policy_json,'$.bo_use_secret') NOT IN(0,1)))
  AND NOT EXISTS(SELECT 1 FROM posts h JOIN boards b ON b.id=h.board_id WHERE b.group_id=x.group_id AND h.secret=0
   AND EXISTS(SELECT 1 FROM legacy_complete_records r WHERE r.source=x.source AND r.post_id=h.id AND r.original_secret=1))
 )
 BEGIN SELECT RAISE(ABORT,'legacy_live_release_denied'); END;
CREATE TRIGGER legacy_live_release_immutable BEFORE UPDATE ON legacy_live_releases BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_live_release_hold BEFORE DELETE ON legacy_live_releases BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;

-- Preserve all former protections on batches that have not been released.
DROP TRIGGER legacy_review_service_board_hold;
CREATE TRIGGER legacy_review_service_board_hold BEFORE UPDATE OF enabled,group_id,slug,list_level,read_level,write_level,comment_level,download_level,upload_count,search_enabled ON boards
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source
  WHERE (x.group_id=OLD.group_id OR x.group_id=NEW.group_id)
  AND ((NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source)
   AND (NEW.enabled<>0 OR NEW.group_id<>OLD.group_id OR NEW.slug<>OLD.slug OR NEW.list_level<>10 OR NEW.read_level<>10 OR NEW.write_level<>10 OR NEW.comment_level<>10 OR NEW.download_level<>10 OR NEW.upload_count<>0 OR NEW.search_enabled<>0))
   OR ((NEW.group_id<>OLD.group_id OR NEW.slug<>OLD.slug) AND EXISTS(SELECT 1 FROM legacy_service_board_policies bp WHERE bp.source=x.source AND bp.board_id=OLD.id))))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_group_hold;
CREATE TRIGGER legacy_review_service_group_hold BEFORE UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>1 AND EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=OLD.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_group_member_hold;
CREATE TRIGGER legacy_review_service_group_member_hold BEFORE INSERT ON group_members
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=NEW.group_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_board_insert_hold;
CREATE TRIGGER legacy_review_service_board_insert_hold BEFORE INSERT ON boards
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=NEW.group_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_post_hold;
CREATE TRIGGER legacy_review_service_post_hold BEFORE INSERT ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=NEW.board_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_comment_hold;
CREATE TRIGGER legacy_review_service_comment_hold BEFORE INSERT ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=NEW.post_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_post_move_hold;
CREATE TRIGGER legacy_review_service_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE (b.id=OLD.board_id OR b.id=NEW.board_id) AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_post_edit_hold;
CREATE TRIGGER legacy_review_service_post_edit_hold BEFORE UPDATE OF author_id,title,body,body_html,secret,pinned,deleted,created_at,updated_at ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)))
 AND NOT (NEW.author_id=OLD.author_id AND NEW.title=OLD.title AND NEW.secret=OLD.secret AND NEW.pinned=OLD.pinned AND NEW.deleted=OLD.deleted AND NEW.created_at=OLD.created_at AND NEW.updated_at=OLD.updated_at AND EXISTS(SELECT 1 FROM legacy_service_image_renderings r WHERE r.post_id=OLD.id AND OLD.body=r.template_body AND OLD.body_html=r.template_html AND NEW.body=r.rendered_body AND NEW.body_html=r.rendered_html))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_post_delete_hold;
CREATE TRIGGER legacy_review_service_post_delete_hold BEFORE DELETE ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_comment_edit_hold;
CREATE TRIGGER legacy_review_service_comment_edit_hold BEFORE UPDATE ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=OLD.post_id AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='comment' AND i.target_id=OLD.id)))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_comment_delete_hold;
CREATE TRIGGER legacy_review_service_comment_delete_hold BEFORE DELETE ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=OLD.post_id AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='comment' AND i.target_id=OLD.id)))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_attachment_board_hold;
CREATE TRIGGER legacy_attachment_board_hold BEFORE UPDATE OF enabled,list_level,read_level,download_level,upload_count,group_id ON boards
 WHEN (NEW.enabled<>0 OR NEW.list_level<>10 OR NEW.read_level<>10 OR NEW.download_level<>10 OR NEW.upload_count<>0 OR NEW.group_id<>OLD.group_id)
 AND EXISTS(SELECT 1 FROM posts p JOIN legacy_attachment_intake a ON a.post_id=p.id WHERE p.board_id=OLD.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=a.source))
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
DROP TRIGGER legacy_attachment_group_hold;
CREATE TRIGGER legacy_attachment_group_hold BEFORE UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>1 AND EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_attachment_intake a ON a.source=x.source WHERE x.group_id=OLD.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
DROP TRIGGER legacy_attachment_group_member_hold;
CREATE TRIGGER legacy_attachment_group_member_hold BEFORE INSERT ON group_members
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_attachment_intake a ON a.source=x.source WHERE x.group_id=NEW.group_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;

-- The old publication record remains an immutable provenance receipt. After
DROP TRIGGER attachment_board_limit;
CREATE TRIGGER attachment_board_limit BEFORE INSERT ON attachments
WHEN EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) BEGIN
 SELECT CASE WHEN NOT (
 (
 substr(NEW.object_key,1,13)<>'legacy-image/'
 AND NOT EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=NEW.post_id AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source) OR EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=p.id)))
 AND EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.uploader_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND NEW.bytes<=b.upload_bytes AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.id=p.author_id AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND u.level>=b.upload_level))
 AND (b.upload_count=10 OR (SELECT COUNT(*) FROM attachments WHERE post_id=NEW.post_id)<b.upload_count)
 ))
 OR (NEW.state='pending' AND NEW.purge_after IS NULL AND NEW.description='' AND NEW.download_count=0 AND EXISTS(
 SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_requirements r ON r.source=l.source AND r.source_post=l.source_post AND r.ordinal=l.ordinal
 JOIN posts p ON p.id=l.post_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id JOIN legacy_import_batches x ON x.source=l.source
 JOIN users u ON u.id=l.actor_id
 WHERE l.attachment_id IS NULL AND l.object_key=NEW.object_key AND l.post_id=NEW.post_id AND l.actor_id=NEW.uploader_id AND l.name=NEW.name AND NEW.bytes=r.bytes AND NEW.image_mime=r.mime
 AND p.deleted=0 AND p.secret=0 AND x.group_id=g.id AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
 AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL
 ))
 ) THEN RAISE(ABORT,'attachment_board_limit') END;
END;
-- Keep the existing restricted-group error precedence after re-creating the
-- earlier board limit trigger. The membership rule itself is unchanged.
DROP TRIGGER group_attachment_insert;
CREATE TRIGGER group_attachment_insert BEFORE INSERT ON attachments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.uploader_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'attachment_post_unavailable'); END;

-- release, normal board/group permissions control service access.
CREATE TRIGGER legacy_live_release_activate AFTER INSERT ON legacy_live_releases BEGIN
 UPDATE board_groups SET members_only=0 WHERE id=(SELECT group_id FROM legacy_import_batches WHERE source=NEW.source);
 UPDATE boards SET enabled=1,search_enabled=1,comments_enabled=1,upload_count=10,
  list_level=CASE WHEN json_extract(bp.policy_json,'$.bo_list_level')<=1 THEN 0 ELSE json_extract(bp.policy_json,'$.bo_list_level') END,
  read_level=CASE WHEN json_extract(bp.policy_json,'$.bo_read_level')<=1 THEN 0 ELSE json_extract(bp.policy_json,'$.bo_read_level') END,
  write_level=max(1,json_extract(bp.policy_json,'$.bo_write_level')),
  comment_level=max(1,json_extract(bp.policy_json,'$.bo_comment_level')),
  download_level=CASE WHEN json_extract(bp.policy_json,'$.bo_download_level')<=1 THEN 0 ELSE json_extract(bp.policy_json,'$.bo_download_level') END,
  upload_level=max(1,json_extract(bp.policy_json,'$.bo_upload_level')),
  secret_mode=json_extract(bp.policy_json,'$.bo_use_secret'),
  write_points=json_extract(bp.policy_json,'$.bo_write_point'),
  comment_points=json_extract(bp.policy_json,'$.bo_comment_point')
 FROM legacy_service_board_policies bp WHERE bp.source=NEW.source AND boards.id=bp.board_id;
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.actor_id,'legacy.live.release',NEW.source);
END;
