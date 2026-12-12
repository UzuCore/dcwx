-- Offline-only inline image dependencies. These do not reserve R2 bytes,
-- create ordinary attachments, or make any archived content visible.
ALTER TABLE legacy_review_service_stages ADD COLUMN image_posts INTEGER NOT NULL DEFAULT 0 CHECK(image_posts BETWEEN 0 AND 5000);
ALTER TABLE legacy_review_service_stages ADD COLUMN expected_images INTEGER NOT NULL DEFAULT 0 CHECK(expected_images BETWEEN 0 AND 2000);
ALTER TABLE legacy_review_service_stages ADD COLUMN expected_image_bytes INTEGER NOT NULL DEFAULT 0 CHECK(expected_image_bytes BETWEEN 0 AND 536870912);
ALTER TABLE legacy_review_service_stages ADD COLUMN image_manifest_sha256 TEXT CHECK(image_manifest_sha256 IS NULL OR (length(image_manifest_sha256)=64 AND image_manifest_sha256 NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE legacy_review_service_stages ADD COLUMN image_requirements_sha256 TEXT CHECK(image_requirements_sha256 IS NULL OR (length(image_requirements_sha256)=64 AND image_requirements_sha256 NOT GLOB '*[^0-9a-f]*'));
CREATE TRIGGER legacy_service_image_receipt_guard BEFORE INSERT ON legacy_review_service_stages BEGIN
 SELECT CASE WHEN (NEW.expected_images=0 AND (NEW.image_posts<>0 OR NEW.expected_image_bytes<>0 OR NEW.image_manifest_sha256 IS NOT NULL OR NEW.image_requirements_sha256 IS NOT NULL))
 OR (NEW.expected_images>0 AND (NEW.image_posts<1 OR NEW.image_posts>NEW.expected_images OR NEW.expected_images>10*NEW.image_posts OR NEW.expected_image_bytes<1 OR NEW.image_manifest_sha256 IS NULL OR NEW.image_requirements_sha256 IS NULL))
 THEN RAISE(ABORT,'legacy_service_image_receipt') END;
END;
CREATE TABLE legacy_service_image_requirements (
 source TEXT NOT NULL REFERENCES legacy_review_service_stages(source),
 source_post TEXT NOT NULL CHECK(length(source_post) BETWEEN 1 AND 80),
 post_id INTEGER NOT NULL REFERENCES posts(id),
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 10),
 manifest_sha256 TEXT NOT NULL CHECK(length(manifest_sha256)=64 AND manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 source_url_sha256 TEXT NOT NULL CHECK(length(source_url_sha256)=64 AND source_url_sha256 NOT GLOB '*[^0-9a-f]*'),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 24 AND 5000000),
 mime TEXT NOT NULL CHECK(mime IN('image/png','image/jpeg','image/webp')),
 width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 4096),
 height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 4096),
 alt TEXT NOT NULL CHECK(length(alt)<=160),
 marker TEXT NOT NULL CHECK(length(marker) BETWEEN 20 AND 100),
 PRIMARY KEY(source,source_post,ordinal),
 UNIQUE(post_id,ordinal),
 UNIQUE(source,marker)
) WITHOUT ROWID;
CREATE INDEX legacy_service_images_post_idx ON legacy_service_image_requirements(post_id);
CREATE TRIGGER legacy_service_image_requirement_guard BEFORE INSERT ON legacy_service_image_requirements BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source
  JOIN legacy_import_items pi ON pi.source=s.source AND pi.kind='post' AND pi.external_id=NEW.source_post AND pi.target_id=NEW.post_id
  JOIN posts p ON p.id=pi.target_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id
  WHERE s.source=NEW.source AND s.image_manifest_sha256=NEW.manifest_sha256 AND x.group_id=g.id
   AND p.deleted=0 AND p.secret=0 AND b.enabled=0 AND b.read_level=10 AND g.members_only=1
   AND instr(p.body_html,'<span>'||NEW.marker||'</span>')>0
   AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
   AND (SELECT COUNT(*) FROM legacy_service_image_requirements WHERE source=NEW.source)<s.expected_images
   AND (SELECT COALESCE(SUM(bytes),0) FROM legacy_service_image_requirements WHERE source=NEW.source)+NEW.bytes<=s.expected_image_bytes
 ) THEN RAISE(ABORT,'legacy_service_image_requirement_denied') END;
END;
CREATE TRIGGER legacy_service_image_requirement_immutable BEFORE UPDATE ON legacy_service_image_requirements BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_service_image_requirement_delete_hold BEFORE DELETE ON legacy_service_image_requirements BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
