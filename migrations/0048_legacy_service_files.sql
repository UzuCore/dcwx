-- Allow new normal attachments on released original posts. Preserve original
-- image binding capacity and immutability; new files use ordinary limits.
DROP TRIGGER attachment_board_limit;
CREATE TRIGGER attachment_board_limit BEFORE INSERT ON attachments
WHEN EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) BEGIN
 SELECT CASE WHEN NOT (
 (
 substr(NEW.object_key,1,13)<>'legacy-image/'
 AND NOT EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=NEW.post_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 AND EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.uploader_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND NEW.bytes<=b.upload_bytes AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.id=p.author_id AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND u.level>=b.upload_level))
 AND (b.upload_count=10 OR (SELECT COUNT(*) FROM attachments a WHERE a.post_id=NEW.post_id AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=a.id))<b.upload_count)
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
DROP TRIGGER attachment_reserve;
CREATE TRIGGER attachment_reserve BEFORE INSERT ON attachments BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes) THEN RAISE(ABORT,'attachment_storage_limit') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) THEN RAISE(ABORT,'attachment_post_unavailable') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM attachments a WHERE a.post_id=NEW.post_id AND (substr(NEW.object_key,1,13)='legacy-image/' OR NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=a.id)))>=10 THEN RAISE(ABORT,'attachment_count_limit') END;
END;
DROP TRIGGER group_attachment_insert;
CREATE TRIGGER group_attachment_insert BEFORE INSERT ON attachments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.uploader_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'attachment_post_unavailable'); END;
-- Service-level descriptions and removal. Source evidence and R2 are preserved.
CREATE TABLE legacy_file_edits (
 media_id INTEGER PRIMARY KEY REFERENCES legacy_complete_media(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=200),
 hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN(0,1)),
 updated_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER legacy_file_edit_guard BEFORE INSERT ON legacy_file_edits
 WHEN NOT EXISTS(SELECT 1 FROM legacy_complete_media m JOIN legacy_live_releases r ON r.source=m.source JOIN posts p ON p.id=m.post_id JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.actor_id WHERE m.id=NEW.media_id AND m.kind='file' AND p.deleted=0 AND u.active=1 AND (u.role='admin' OR (u.id=p.author_id AND b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND (EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=0) OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))))
 BEGIN SELECT RAISE(ABORT,'legacy_file_edit_denied'); END;
CREATE TRIGGER legacy_file_edit_update_guard BEFORE UPDATE ON legacy_file_edits
 WHEN NEW.media_id<>OLD.media_id OR NOT EXISTS(SELECT 1 FROM legacy_complete_media m JOIN legacy_live_releases r ON r.source=m.source JOIN posts p ON p.id=m.post_id JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.actor_id WHERE m.id=NEW.media_id AND m.kind='file' AND p.deleted=0 AND u.active=1 AND (u.role='admin' OR (u.id=p.author_id AND b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND (EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=0) OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))))
 BEGIN SELECT RAISE(ABORT,'legacy_file_edit_denied'); END;
