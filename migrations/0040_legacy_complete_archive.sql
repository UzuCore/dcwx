-- Full historical service snapshot; only offline, sealed private batches may use it.
ALTER TABLE legacy_import_batches ADD COLUMN complete_archive INTEGER NOT NULL DEFAULT 0 CHECK(complete_archive IN(0,1));
CREATE TRIGGER legacy_complete_flag_hold BEFORE UPDATE OF complete_archive ON legacy_import_batches
 WHEN NEW.complete_archive<>OLD.complete_archive BEGIN SELECT RAISE(ABORT,'legacy_import_immutable'); END;
CREATE TABLE legacy_complete_receipts (
 source TEXT PRIMARY KEY REFERENCES legacy_review_service_stages(source),
 content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
 media_sha256 TEXT NOT NULL CHECK(length(media_sha256)=64),
 source_files INTEGER NOT NULL CHECK(source_files BETWEEN 0 AND 100),
 source_images INTEGER NOT NULL CHECK(source_images BETWEEN 0 AND 2000),
 extra_bytes INTEGER NOT NULL CHECK(extra_bytes BETWEEN 0 AND 3221225472)
) WITHOUT ROWID;
CREATE TABLE legacy_complete_records (
 source TEXT NOT NULL REFERENCES legacy_complete_receipts(source),
 kind TEXT NOT NULL CHECK(kind IN('post','comment')),
 external_id TEXT NOT NULL,
 target_id INTEGER NOT NULL,
 post_id INTEGER NOT NULL REFERENCES posts(id),
 source_author TEXT NOT NULL,
 parent_external_id TEXT,
 original_secret INTEGER NOT NULL CHECK(original_secret IN(0,1)),
 source_body TEXT NOT NULL,
 source_body_sha256 TEXT NOT NULL CHECK(length(source_body_sha256)=64),
 metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)),
 render_mode TEXT NOT NULL CHECK(render_mode IN('reviewed','safe-text')),
 PRIMARY KEY(source,kind,external_id),
 UNIQUE(kind,target_id)
) WITHOUT ROWID;
CREATE TABLE legacy_complete_objects (
 source TEXT NOT NULL REFERENCES legacy_complete_receipts(source),
 object_key TEXT NOT NULL UNIQUE CHECK(length(object_key)=80 AND substr(object_key,1,16)='legacy-complete/' AND substr(object_key,17) NOT GLOB '*[^0-9a-f]*'),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 268435456),
 PRIMARY KEY(source,sha256)
) WITHOUT ROWID;
CREATE TABLE legacy_complete_media (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL REFERENCES legacy_complete_receipts(source),
 post_id INTEGER NOT NULL REFERENCES posts(id),
 source_post TEXT NOT NULL,
 source_write TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('file','image')),
 ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 status TEXT NOT NULL,
 sha256 TEXT,
 bytes INTEGER,
 object_key TEXT,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 reference_json TEXT NOT NULL CHECK(json_valid(reference_json)),
 CHECK((sha256 IS NULL AND bytes IS NULL AND object_key IS NULL) OR (length(sha256)=64 AND bytes BETWEEN 1 AND 268435456 AND object_key IS NOT NULL)),
 UNIQUE(source,kind,source_write,ordinal)
);
CREATE INDEX legacy_complete_media_post_idx ON legacy_complete_media(post_id,id);
CREATE TRIGGER legacy_complete_receipt_guard BEFORE INSERT ON legacy_complete_receipts
 WHEN NOT EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.source=NEW.source AND x.complete_archive=1 AND x.archived_members>0 AND x.board_count=s.source_boards AND x.post_count=s.source_posts AND x.comment_count=s.source_comments AND s.board_policy_sha256 IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'legacy_complete_receipt_denied'); END;
CREATE TRIGGER legacy_complete_record_guard BEFORE INSERT ON legacy_complete_records
 WHEN NOT EXISTS(SELECT 1 FROM legacy_import_items i JOIN legacy_import_items p ON p.source=i.source AND p.kind='post' AND p.target_id=NEW.post_id WHERE i.source=NEW.source AND i.kind=NEW.kind AND i.external_id=NEW.external_id AND i.target_id=NEW.target_id)
 BEGIN SELECT RAISE(ABORT,'legacy_complete_record_denied'); END;
CREATE TRIGGER legacy_complete_media_guard BEFORE INSERT ON legacy_complete_media
 WHEN NOT EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=NEW.source AND i.kind='post' AND i.external_id=NEW.source_post AND i.target_id=NEW.post_id)
 BEGIN SELECT RAISE(ABORT,'legacy_complete_media_denied'); END;
CREATE TRIGGER legacy_complete_object_guard BEFORE INSERT ON legacy_complete_objects BEGIN
 SELECT CASE WHEN NEW.object_key<>'legacy-complete/'||NEW.sha256 OR NOT EXISTS(SELECT 1 FROM storage_quota WHERE id=1 AND used_bytes+NEW.bytes<=max_bytes)
 OR (SELECT COALESCE(SUM(bytes),0) FROM legacy_complete_objects WHERE source=NEW.source)+NEW.bytes>(SELECT extra_bytes FROM legacy_complete_receipts WHERE source=NEW.source)
 THEN RAISE(ABORT,'legacy_complete_object_denied') END;
END;
CREATE TRIGGER legacy_complete_object_quota AFTER INSERT ON legacy_complete_objects BEGIN UPDATE storage_quota SET used_bytes=used_bytes+NEW.bytes WHERE id=1; END;
CREATE TRIGGER legacy_complete_receipts_immutable BEFORE UPDATE ON legacy_complete_receipts BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_complete_receipts_hold BEFORE DELETE ON legacy_complete_receipts BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_complete_records_immutable BEFORE UPDATE ON legacy_complete_records BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_complete_records_hold BEFORE DELETE ON legacy_complete_records BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_complete_objects_immutable BEFORE UPDATE ON legacy_complete_objects BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_complete_objects_hold BEFORE DELETE ON legacy_complete_objects BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_complete_media_immutable BEFORE UPDATE ON legacy_complete_media BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_complete_media_hold BEFORE DELETE ON legacy_complete_media BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER post_write_guard;
CREATE TRIGGER post_write_guard BEFORE INSERT ON posts WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=NEW.author_id WHERE b.id=NEW.board_id AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND NEW.pinned=0)))
 AND NOT EXISTS(
  SELECT 1 FROM legacy_archived_members m JOIN legacy_import_batches x ON x.source=m.source JOIN boards b ON b.group_id=x.group_id JOIN legacy_import_items bi ON bi.source=x.source AND bi.kind='board' AND bi.target_id=b.id JOIN users u ON u.id=m.user_id
  WHERE m.user_id=NEW.author_id AND b.id=NEW.board_id AND u.active=0 AND u.role='member' AND u.password_hash='!legacy-archive-locked'
  AND NEW.pinned=0 AND (NEW.secret=0 OR x.complete_archive=1) AND b.enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
 ) THEN RAISE(ABORT,'post_forbidden') END;
END;
DROP TRIGGER comment_write_guard;
CREATE TRIGGER comment_write_guard BEFORE INSERT ON comments WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.author_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND b.comments_enabled=1 AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.comment_level AND (p.secret=0 OR p.author_id=u.id)))
 )
 AND NOT EXISTS(
  SELECT 1 FROM legacy_archived_members m JOIN legacy_import_batches x ON x.source=m.source JOIN legacy_import_items pi ON pi.source=x.source AND pi.kind='post' AND pi.target_id=NEW.post_id JOIN posts p ON p.id=pi.target_id JOIN boards b ON b.id=p.board_id AND b.group_id=x.group_id JOIN users u ON u.id=m.user_id
  WHERE m.user_id=NEW.author_id AND u.active=0 AND u.role='member' AND u.password_hash='!legacy-archive-locked'
  AND p.deleted=0 AND (p.secret=0 OR x.complete_archive=1) AND b.enabled=1 AND b.comments_enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
 ) THEN RAISE(ABORT,'comment_forbidden') END;
END;
