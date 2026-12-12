-- Dependencies of a privately materialized service thread. Ordinary uploads and
-- their existing 20MB constraint remain unchanged. A requirement is not a file
-- reservation and does not assert an object exists in production.
ALTER TABLE legacy_review_service_stages ADD COLUMN expected_files INTEGER NOT NULL DEFAULT 0 CHECK(expected_files BETWEEN 0 AND 100);
ALTER TABLE legacy_review_service_stages ADD COLUMN expected_bytes INTEGER NOT NULL DEFAULT 0 CHECK(expected_bytes BETWEEN 0 AND 3221225472);
ALTER TABLE legacy_review_service_stages ADD COLUMN file_manifest_sha256 TEXT CHECK(file_manifest_sha256 IS NULL OR (length(file_manifest_sha256)=64 AND file_manifest_sha256 NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE legacy_review_service_stages ADD COLUMN file_requirements_sha256 TEXT CHECK(file_requirements_sha256 IS NULL OR (length(file_requirements_sha256)=64 AND file_requirements_sha256 NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE legacy_review_service_stages ADD COLUMN normalized_posts INTEGER NOT NULL DEFAULT 0 CHECK(normalized_posts BETWEEN 0 AND 5000);
ALTER TABLE legacy_review_service_stages ADD COLUMN presentation_approval_sha256 TEXT CHECK(presentation_approval_sha256 IS NULL OR (length(presentation_approval_sha256)=64 AND presentation_approval_sha256 NOT GLOB '*[^0-9a-f]*'));
CREATE TRIGGER legacy_service_file_receipt_guard BEFORE INSERT ON legacy_review_service_stages BEGIN
 SELECT CASE WHEN (NEW.expected_files=0 AND (NEW.expected_bytes<>0 OR NEW.file_manifest_sha256 IS NOT NULL OR NEW.file_requirements_sha256 IS NOT NULL))
 OR (NEW.expected_files>0 AND (NEW.expected_bytes=0 OR NEW.file_manifest_sha256 IS NULL OR NEW.file_requirements_sha256 IS NULL))
 OR (NEW.normalized_posts=0 AND NEW.presentation_approval_sha256 IS NOT NULL)
 OR (NEW.normalized_posts>0 AND NEW.presentation_approval_sha256 IS NULL)
 THEN RAISE(ABORT,'legacy_service_file_receipt') END;
END;
CREATE TABLE legacy_service_file_requirements (
 source TEXT NOT NULL REFERENCES legacy_review_service_stages(source),
 source_board TEXT NOT NULL CHECK(length(source_board) BETWEEN 1 AND 20),
 source_post TEXT NOT NULL CHECK(length(source_post) BETWEEN 1 AND 80),
 source_slot INTEGER NOT NULL CHECK(source_slot BETWEEN 0 AND 2147483647),
 post_id INTEGER NOT NULL REFERENCES posts(id),
 manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 object_key TEXT NOT NULL UNIQUE CHECK(length(object_key)=71 AND substr(object_key,1,7)='legacy/' AND substr(object_key,8) NOT GLOB '*[^0-9a-f]*'),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 160),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 268435456),
 PRIMARY KEY(source,source_post,source_slot)
) WITHOUT ROWID;
CREATE INDEX legacy_service_file_post_idx ON legacy_service_file_requirements(post_id);
CREATE TRIGGER legacy_service_file_requirement_guard BEFORE INSERT ON legacy_service_file_requirements BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM legacy_review_service_stages s
  JOIN legacy_import_batches x ON x.source=s.source
  JOIN legacy_import_items pi ON pi.source=s.source AND pi.kind='post' AND pi.external_id=NEW.source_post AND pi.target_id=NEW.post_id
  JOIN posts p ON p.id=pi.target_id
  JOIN legacy_import_items bi ON bi.source=s.source AND bi.kind='board' AND bi.external_id=NEW.source_board AND bi.target_id=p.board_id
  JOIN boards b ON b.id=p.board_id
  JOIN board_groups g ON g.id=b.group_id
  WHERE s.source=NEW.source AND s.file_manifest_sha256=NEW.manifest_sha256
   AND x.group_id=b.group_id AND p.secret=0 AND p.deleted=0 AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.download_level=10 AND b.upload_count=0
   AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
   AND (SELECT COUNT(*) FROM legacy_service_file_requirements WHERE source=NEW.source)<s.expected_files
   AND (SELECT COALESCE(SUM(bytes),0) FROM legacy_service_file_requirements WHERE source=NEW.source)+NEW.bytes<=s.expected_bytes
 ) OR (SELECT COUNT(*) FROM legacy_service_file_requirements WHERE post_id=NEW.post_id)>=10
 THEN RAISE(ABORT,'legacy_service_file_requirement_denied') END;
END;
CREATE TRIGGER legacy_service_file_requirement_immutable BEFORE UPDATE ON legacy_service_file_requirements BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_service_file_requirement_delete_hold BEFORE DELETE ON legacy_service_file_requirements BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_service_intake_requirement BEFORE INSERT ON legacy_attachment_intake
 WHEN EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=NEW.source)
 AND NOT EXISTS(SELECT 1 FROM legacy_service_file_requirements f WHERE f.source=NEW.source AND f.source_board=NEW.source_board AND f.source_post=NEW.source_post AND f.source_slot=NEW.source_slot AND f.post_id=NEW.post_id AND f.manifest_sha256=NEW.manifest_sha256 AND f.sha256=NEW.sha256 AND f.object_key=NEW.object_key AND f.name=NEW.name AND f.bytes=NEW.bytes)
 BEGIN SELECT RAISE(ABORT,'legacy_service_file_requirement_missing'); END;
