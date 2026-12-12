-- Optional exact policy seal for reviewed member-only offline import.
-- No publication, grant, or runtime access exception is introduced.
ALTER TABLE legacy_review_service_stages ADD COLUMN board_policy_sha256 TEXT CHECK(board_policy_sha256 IS NULL OR (length(board_policy_sha256)=64 AND board_policy_sha256 NOT GLOB '*[^0-9a-f]*'));
CREATE TABLE legacy_service_board_policies (
 source TEXT NOT NULL REFERENCES legacy_review_service_stages(source),
 source_board TEXT NOT NULL CHECK(length(source_board) BETWEEN 1 AND 80),
 board_id INTEGER NOT NULL UNIQUE REFERENCES boards(id),
 visibility TEXT NOT NULL CHECK(visibility IN('public','member-only')),
 policy_json TEXT NOT NULL CHECK(json_valid(policy_json) AND length(policy_json)<=4096),
 notice_json TEXT NOT NULL CHECK(json_valid(notice_json) AND length(notice_json)<=100000),
 PRIMARY KEY(source,source_board)
) WITHOUT ROWID;
CREATE TRIGGER legacy_service_board_policy_guard BEFORE INSERT ON legacy_service_board_policies
 WHEN NOT EXISTS(
  SELECT 1 FROM legacy_review_service_stages s JOIN legacy_import_batches x ON x.source=s.source
  JOIN legacy_import_items i ON i.source=s.source AND i.kind='board' AND i.external_id=NEW.source_board AND i.target_id=NEW.board_id
  JOIN boards b ON b.id=i.target_id JOIN board_groups g ON g.id=b.group_id
  WHERE s.source=NEW.source AND s.board_policy_sha256 IS NOT NULL AND x.group_id=g.id AND b.enabled=0
  AND b.list_level=10 AND b.read_level=10 AND b.write_level=10 AND b.comment_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0
  AND g.members_only=1 AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id)
  AND (SELECT COUNT(*) FROM legacy_service_board_policies WHERE source=NEW.source)<x.board_count
 )
 BEGIN SELECT RAISE(ABORT,'legacy_service_board_policy_denied'); END;
CREATE TRIGGER legacy_service_board_policy_immutable BEFORE UPDATE ON legacy_service_board_policies
 BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_service_board_policy_delete_hold BEFORE DELETE ON legacy_service_board_policies
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_service_board_policy_name_hold BEFORE UPDATE OF name ON boards
 WHEN NEW.name<>OLD.name AND EXISTS(SELECT 1 FROM legacy_service_board_policies WHERE board_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
