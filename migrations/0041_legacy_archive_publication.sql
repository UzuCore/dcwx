-- Explicit read-only release; the underlying held archive and users remain locked.
CREATE INDEX legacy_complete_records_post_secret_idx ON legacy_complete_records(source,post_id,original_secret);
CREATE TABLE legacy_archive_publications (
 source TEXT PRIMARY KEY REFERENCES legacy_complete_receipts(source),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
 media_sha256 TEXT NOT NULL CHECK(length(media_sha256)=64),
 board_policy_sha256 TEXT NOT NULL CHECK(length(board_policy_sha256)=64),
 r2_receipt_sha256 TEXT NOT NULL CHECK(length(r2_receipt_sha256)=64 AND r2_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE TRIGGER legacy_archive_publish_guard BEFORE INSERT ON legacy_archive_publications
 WHEN NEW.active<>1 OR NOT EXISTS(
  SELECT 1 FROM legacy_complete_receipts r JOIN legacy_import_batches x ON x.source=r.source
  JOIN legacy_review_service_stages s ON s.source=x.source JOIN users u ON u.id=NEW.actor_id
  JOIN board_groups g ON g.id=x.group_id
  WHERE r.source=NEW.source AND x.complete_archive=1 AND r.content_sha256=NEW.content_sha256
  AND r.media_sha256=NEW.media_sha256 AND s.board_policy_sha256=NEW.board_policy_sha256
  AND u.active=1 AND u.role='admin' AND u.withdrawn_at IS NULL AND g.members_only=1
  AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
  AND x.post_count=s.source_posts AND x.comment_count=s.source_comments AND x.board_count=s.source_boards
  AND s.expected_files=(SELECT COUNT(*) FROM legacy_attachment_intake f WHERE f.source=x.source AND f.state='verified')
  AND s.expected_images=(SELECT COUNT(*) FROM legacy_service_image_bindings l JOIN attachments a ON a.id=l.attachment_id WHERE l.source=x.source AND a.state='active')
 )
 BEGIN SELECT RAISE(ABORT,'legacy_archive_publish_denied'); END;
CREATE TRIGGER legacy_archive_publication_immutable BEFORE UPDATE ON legacy_archive_publications
 WHEN NOT (NEW.source=OLD.source AND NEW.actor_id=OLD.actor_id AND NEW.content_sha256=OLD.content_sha256 AND NEW.media_sha256=OLD.media_sha256 AND NEW.board_policy_sha256=OLD.board_policy_sha256 AND NEW.r2_receipt_sha256=OLD.r2_receipt_sha256 AND NEW.created_at=OLD.created_at AND OLD.active=1 AND NEW.active=0)
 BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_archive_publication_delete_hold BEFORE DELETE ON legacy_archive_publications
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
