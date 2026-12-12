-- Approved private image intake: existing attachment quota/count/byte checks
-- still run. Only a held, immutable image requirement can authorize this path.
CREATE TABLE legacy_service_image_bindings (
 source TEXT NOT NULL,
 source_post TEXT NOT NULL,
 ordinal INTEGER NOT NULL,
 post_id INTEGER NOT NULL REFERENCES posts(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 object_key TEXT NOT NULL UNIQUE CHECK(length(object_key)=77 AND substr(object_key,1,13)='legacy-image/' AND substr(object_key,14) NOT GLOB '*[^0-9a-f]*'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 attachment_id INTEGER UNIQUE REFERENCES attachments(id),
 PRIMARY KEY(source,source_post,ordinal),
 FOREIGN KEY(source,source_post,ordinal) REFERENCES legacy_service_image_requirements(source,source_post,ordinal)
) WITHOUT ROWID;
CREATE INDEX legacy_service_image_binding_post ON legacy_service_image_bindings(post_id);
CREATE TRIGGER legacy_service_image_binding_guard BEFORE INSERT ON legacy_service_image_bindings BEGIN
 SELECT CASE WHEN NEW.attachment_id IS NOT NULL OR NOT EXISTS(
 SELECT 1 FROM legacy_service_image_requirements r
 JOIN legacy_import_batches x ON x.source=r.source
 JOIN posts p ON p.id=r.post_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id
 JOIN users u ON u.id=NEW.actor_id
 WHERE r.source=NEW.source AND r.source_post=NEW.source_post AND r.ordinal=NEW.ordinal AND r.post_id=NEW.post_id
 AND p.deleted=0 AND p.secret=0 AND x.group_id=g.id AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0
 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
 AND u.role='admin' AND u.active=1 AND u.withdrawn_at IS NULL
 ) THEN RAISE(ABORT,'legacy_image_binding_denied') END;
END;
CREATE TRIGGER legacy_service_image_binding_immutable BEFORE UPDATE ON legacy_service_image_bindings
 WHEN NEW.source IS NOT OLD.source OR NEW.source_post IS NOT OLD.source_post OR NEW.ordinal IS NOT OLD.ordinal OR NEW.post_id IS NOT OLD.post_id OR NEW.actor_id IS NOT OLD.actor_id OR NEW.object_key IS NOT OLD.object_key OR NEW.name IS NOT OLD.name OR OLD.attachment_id IS NOT NULL OR NEW.attachment_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM attachments a JOIN legacy_service_image_requirements r ON r.source=OLD.source AND r.source_post=OLD.source_post AND r.ordinal=OLD.ordinal WHERE a.id=NEW.attachment_id AND a.post_id=OLD.post_id AND a.uploader_id=OLD.actor_id AND a.object_key=OLD.object_key AND a.name=OLD.name AND a.bytes=r.bytes AND a.image_mime=r.mime AND a.state='pending')
 BEGIN SELECT RAISE(ABORT,'legacy_image_binding_immutable'); END;
CREATE TRIGGER legacy_service_image_binding_delete_hold BEFORE DELETE ON legacy_service_image_bindings BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;

-- Reuse the original per-board rule verbatim for every ordinary attachment.
-- Held service posts and reserved legacy-image keys require an exact intent.
DROP TRIGGER attachment_board_limit;
CREATE TRIGGER attachment_board_limit BEFORE INSERT ON attachments
WHEN EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) BEGIN
 SELECT CASE WHEN NOT (
 (
 substr(NEW.object_key,1,13)<>'legacy-image/'
 AND NOT EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=NEW.post_id)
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
CREATE TRIGGER legacy_service_image_attachment_update BEFORE UPDATE ON attachments
 WHEN EXISTS(SELECT 1 FROM legacy_service_image_bindings WHERE object_key=OLD.object_key)
 AND NOT (OLD.state='pending' AND NEW.state='active' AND NEW.id=OLD.id AND NEW.post_id=OLD.post_id AND NEW.uploader_id=OLD.uploader_id AND NEW.object_key=OLD.object_key AND NEW.name=OLD.name AND NEW.bytes=OLD.bytes AND NEW.image_mime IS OLD.image_mime AND NEW.created_at=OLD.created_at AND NEW.purge_after IS OLD.purge_after AND NEW.description=OLD.description AND NEW.download_count=OLD.download_count AND EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN users u ON u.id=l.actor_id WHERE l.object_key=OLD.object_key AND l.attachment_id=OLD.id AND u.active=1 AND u.role='admin' AND u.withdrawn_at IS NULL))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_service_image_attachment_delete BEFORE DELETE ON attachments
 WHEN EXISTS(SELECT 1 FROM legacy_service_image_bindings WHERE object_key=OLD.object_key)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;

CREATE TABLE legacy_service_image_renderings (
 source TEXT NOT NULL REFERENCES legacy_review_service_stages(source),
 source_post TEXT NOT NULL,
 post_id INTEGER PRIMARY KEY REFERENCES posts(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 template_body TEXT NOT NULL CHECK(length(template_body) BETWEEN 1 AND 20000),
 template_html TEXT NOT NULL CHECK(length(template_html) BETWEEN 1 AND 50000),
 rendered_body TEXT NOT NULL CHECK(length(rendered_body) BETWEEN 1 AND 20000),
 rendered_html TEXT NOT NULL CHECK(length(rendered_html) BETWEEN 1 AND 50000),
 UNIQUE(source,source_post)
);
CREATE TRIGGER legacy_service_image_rendering_guard BEFORE INSERT ON legacy_service_image_renderings BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id
 JOIN legacy_import_batches x ON x.source=NEW.source AND x.group_id=g.id
 JOIN legacy_import_items i ON i.source=x.source AND i.kind='post' AND i.external_id=NEW.source_post AND i.target_id=p.id
 JOIN users u ON u.id=NEW.actor_id
 WHERE p.id=NEW.post_id AND p.body=NEW.template_body AND p.body_html=NEW.template_html AND p.secret=0 AND p.deleted=0
 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0 AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
 AND u.active=1 AND u.role='admin' AND u.withdrawn_at IS NULL
 AND EXISTS(SELECT 1 FROM legacy_service_image_requirements r WHERE r.source=x.source AND r.source_post=NEW.source_post AND r.post_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM legacy_service_image_requirements r LEFT JOIN legacy_service_image_bindings l ON l.source=r.source AND l.source_post=r.source_post AND l.ordinal=r.ordinal LEFT JOIN attachments a ON a.id=l.attachment_id WHERE r.source=x.source AND r.source_post=NEW.source_post AND (a.id IS NULL OR a.state<>'active' OR a.post_id<>p.id OR l.actor_id<>NEW.actor_id))
 ) THEN RAISE(ABORT,'legacy_image_rendering_denied') END;
END;
CREATE TRIGGER legacy_service_image_rendering_immutable BEFORE UPDATE ON legacy_service_image_renderings BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_service_image_rendering_delete_hold BEFORE DELETE ON legacy_service_image_renderings BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
-- The only permitted edit is the exact recorded one-time placeholder replacement.
DROP TRIGGER legacy_review_service_post_edit_hold;
CREATE TRIGGER legacy_review_service_post_edit_hold BEFORE UPDATE OF author_id,title,body,body_html,secret,pinned,deleted,created_at,updated_at ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id)
 AND NOT (NEW.author_id=OLD.author_id AND NEW.title=OLD.title AND NEW.secret=OLD.secret AND NEW.pinned=OLD.pinned AND NEW.deleted=OLD.deleted AND NEW.created_at=OLD.created_at AND NEW.updated_at=OLD.updated_at AND EXISTS(
 SELECT 1 FROM legacy_service_image_renderings r WHERE r.post_id=OLD.id AND OLD.body=r.template_body AND OLD.body_html=r.template_html AND NEW.body=r.rendered_body AND NEW.body_html=r.rendered_html))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;

-- Ordinary archive-file intake can coexist only with fully bound inline images.
DROP TRIGGER legacy_attachment_reserve;
CREATE TRIGGER legacy_attachment_reserve BEFORE INSERT ON legacy_attachment_intake BEGIN
 SELECT CASE WHEN NEW.state<>'reserved' OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND active=1 AND role='admin' AND withdrawn_at IS NULL)
 THEN RAISE(ABORT,'legacy_attachment_admin_required') END;
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM legacy_import_batches x
  JOIN legacy_import_items pi ON pi.source=x.source AND pi.kind='post' AND pi.external_id=NEW.source_post AND pi.target_id=NEW.post_id
  JOIN posts p ON p.id=pi.target_id
  JOIN boards b ON b.id=p.board_id
  JOIN legacy_import_items bi ON bi.source=x.source AND bi.kind='board' AND bi.external_id=NEW.source_board AND bi.target_id=b.id
  JOIN board_groups g ON g.id=b.group_id
  WHERE x.source=NEW.source AND x.group_id=g.id AND p.deleted=0 AND p.secret=0
   AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0
   AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
   AND NOT EXISTS(SELECT 1 FROM attachments a WHERE a.post_id=p.id AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l JOIN legacy_service_image_renderings r ON r.post_id=l.post_id WHERE l.attachment_id=a.id AND l.source=x.source AND a.state='active'))
 ) THEN RAISE(ABORT,'legacy_attachment_archive_required') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM legacy_attachment_intake WHERE source=NEW.source AND manifest_sha256<>NEW.manifest_sha256)
 THEN RAISE(ABORT,'legacy_attachment_manifest_conflict') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM legacy_attachment_intake WHERE post_id=NEW.post_id)>=10
  OR (SELECT COUNT(*) FROM legacy_attachment_intake WHERE source=NEW.source)>=20000
 THEN RAISE(ABORT,'legacy_attachment_count_limit') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes)
 THEN RAISE(ABORT,'attachment_storage_limit') END;
END;
