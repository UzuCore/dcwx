-- Private offline intake only. No normal attachment limit or download route change.
-- A separate namespace cannot be reached through the ordinary attachment routes.
CREATE TABLE legacy_attachment_intake (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL REFERENCES legacy_import_batches(source),
 source_board TEXT NOT NULL CHECK(length(source_board) BETWEEN 1 AND 20),
 source_post TEXT NOT NULL CHECK(length(source_post) BETWEEN 1 AND 80),
 source_slot INTEGER NOT NULL CHECK(source_slot BETWEEN 0 AND 2147483647),
 post_id INTEGER NOT NULL REFERENCES posts(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 object_key TEXT NOT NULL UNIQUE CHECK(length(object_key)=71 AND substr(object_key,1,7)='legacy/' AND substr(object_key,8) NOT GLOB '*[^0-9a-f]*'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 268435456),
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN('reserved','verified','deleting')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
 UNIQUE(source,source_post,source_slot)
);
CREATE INDEX legacy_attachment_post_idx ON legacy_attachment_intake(post_id,id);
CREATE INDEX legacy_attachment_source_idx ON legacy_attachment_intake(source,id);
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
   AND NOT EXISTS(SELECT 1 FROM attachments WHERE post_id=p.id)
 ) THEN RAISE(ABORT,'legacy_attachment_archive_required') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM legacy_attachment_intake WHERE source=NEW.source AND manifest_sha256<>NEW.manifest_sha256)
 THEN RAISE(ABORT,'legacy_attachment_manifest_conflict') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM legacy_attachment_intake WHERE post_id=NEW.post_id)>=10
  OR (SELECT COUNT(*) FROM legacy_attachment_intake WHERE source=NEW.source)>=20000
 THEN RAISE(ABORT,'legacy_attachment_count_limit') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes)
 THEN RAISE(ABORT,'attachment_storage_limit') END;
END;
CREATE TRIGGER legacy_attachment_charge AFTER INSERT ON legacy_attachment_intake BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes+NEW.bytes WHERE id=1;
END;
CREATE TRIGGER legacy_attachment_immutable BEFORE UPDATE OF source,source_board,source_post,source_slot,post_id,actor_id,manifest_sha256,sha256,object_key,name,bytes,created_at ON legacy_attachment_intake BEGIN
 SELECT RAISE(ABORT,'legacy_attachment_immutable');
END;
CREATE TRIGGER legacy_attachment_state BEFORE UPDATE OF state ON legacy_attachment_intake BEGIN
 SELECT CASE WHEN NOT ((OLD.state='reserved' AND NEW.state IN('verified','deleting')) OR (OLD.state='verified' AND NEW.state='deleting') OR NEW.state=OLD.state)
 THEN RAISE(ABORT,'legacy_attachment_transition') END;
END;
CREATE TRIGGER legacy_attachment_delete BEFORE DELETE ON legacy_attachment_intake WHEN OLD.state<>'deleting' BEGIN
 SELECT RAISE(ABORT,'legacy_attachment_delete_requires_cleanup');
END;
CREATE TRIGGER legacy_attachment_release AFTER DELETE ON legacy_attachment_intake BEGIN
 UPDATE storage_quota SET used_bytes=used_bytes-OLD.bytes WHERE id=1;
END;
-- Hold this archive's publication until a later explicit, reviewed release workflow.
-- The normal upload/write paths are not used and are not relaxed.
CREATE TRIGGER legacy_attachment_board_hold BEFORE UPDATE OF enabled,list_level,read_level,download_level,upload_count,group_id ON boards
 WHEN (NEW.enabled<>0 OR NEW.list_level<>10 OR NEW.read_level<>10 OR NEW.download_level<>10 OR NEW.upload_count<>0 OR NEW.group_id<>OLD.group_id)
 AND EXISTS(SELECT 1 FROM posts p JOIN legacy_attachment_intake a ON a.post_id=p.id WHERE p.board_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
CREATE TRIGGER legacy_attachment_group_hold BEFORE UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>1 AND EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_attachment_intake a ON a.source=x.source WHERE x.group_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
CREATE TRIGGER legacy_attachment_group_member_hold BEFORE INSERT ON group_members
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_attachment_intake a ON a.source=x.source WHERE x.group_id=NEW.group_id)
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
CREATE TRIGGER legacy_attachment_post_hold BEFORE UPDATE OF board_id,deleted,secret ON posts
 WHEN (NEW.board_id<>OLD.board_id OR NEW.deleted<>0 OR NEW.secret<>0)
 AND EXISTS(SELECT 1 FROM legacy_attachment_intake WHERE post_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
CREATE TRIGGER legacy_attachment_provenance_hold BEFORE DELETE ON legacy_import_items
 WHEN EXISTS(SELECT 1 FROM legacy_attachment_intake a WHERE a.source=OLD.source AND ((OLD.kind='post' AND a.source_post=OLD.external_id) OR (OLD.kind='board' AND a.source_board=OLD.external_id)))
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
CREATE TRIGGER legacy_attachment_batch_hold BEFORE UPDATE OF group_id,digest ON legacy_import_batches
 WHEN (NEW.group_id IS NOT OLD.group_id OR NEW.digest<>OLD.digest) AND EXISTS(SELECT 1 FROM legacy_attachment_intake WHERE source=OLD.source)
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
