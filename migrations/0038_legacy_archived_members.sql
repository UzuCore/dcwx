-- Historical attribution only. No credentials, login, role or points are
-- imported. These records cannot be activated by ordinary account operations.
ALTER TABLE legacy_import_batches ADD COLUMN archived_members INTEGER NOT NULL DEFAULT 0 CHECK(archived_members BETWEEN 0 AND 5000);
CREATE TRIGGER legacy_import_archived_count_immutable BEFORE UPDATE OF archived_members ON legacy_import_batches
 WHEN NEW.archived_members<>OLD.archived_members BEGIN SELECT RAISE(ABORT,'legacy_import_immutable'); END;
CREATE TABLE legacy_archived_members (
 source TEXT NOT NULL REFERENCES legacy_import_batches(source),
 source_id TEXT NOT NULL CHECK(length(source_id) BETWEEN 1 AND 80),
 source_no INTEGER NOT NULL CHECK(source_no>0),
 user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
 profile_json TEXT NOT NULL CHECK(json_valid(profile_json)),
 state TEXT NOT NULL CHECK(state IN('identity_verification_required','manual_review')),
 PRIMARY KEY(source,source_id),
 UNIQUE(source,source_no)
) WITHOUT ROWID;
CREATE TRIGGER legacy_archived_member_guard BEFORE INSERT ON legacy_archived_members BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM legacy_import_batches x JOIN users actor ON actor.id=x.actor_id JOIN users u ON u.id=NEW.user_id
  WHERE x.source=NEW.source AND x.archived_members>0 AND actor.active=1 AND actor.role='admin' AND actor.withdrawn_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
  AND u.active=0 AND u.role='member' AND u.level=1 AND u.email_verified_at IS NULL AND u.withdrawn_at IS NULL
  AND u.password_hash='!legacy-archive-locked' AND u.username GLOB 'legacy_[0-9a-f]*' AND length(u.username)=24
  AND u.email LIKE 'archive-%@invalid.test' AND u.point_balance=0 AND u.profile_public=0 AND u.receive_messages=0 AND u.receive_notifications=0
  AND NOT EXISTS(SELECT 1 FROM sessions WHERE user_id=u.id)
  AND (SELECT COUNT(*) FROM legacy_archived_members WHERE source=x.source)<x.archived_members
  AND json_extract(NEW.profile_json,'$.source_id')=NEW.source_id AND json_extract(NEW.profile_json,'$.source_no')=NEW.source_no
  AND json_extract(NEW.profile_json,'$.state')=NEW.state
 ) THEN RAISE(ABORT,'legacy_archived_member_denied') END;
END;
CREATE TRIGGER legacy_archived_member_immutable BEFORE UPDATE ON legacy_archived_members BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_archived_member_delete_hold BEFORE DELETE ON legacy_archived_members BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_archived_account_hold BEFORE UPDATE ON users WHEN EXISTS(SELECT 1 FROM legacy_archived_members WHERE user_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_archived_account_locked'); END;
CREATE TRIGGER legacy_archived_account_delete_hold BEFORE DELETE ON users WHEN EXISTS(SELECT 1 FROM legacy_archived_members WHERE user_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_archived_account_locked'); END;
CREATE TRIGGER legacy_archived_session_hold BEFORE INSERT ON sessions WHEN EXISTS(SELECT 1 FROM legacy_archived_members WHERE user_id=NEW.user_id)
 BEGIN SELECT RAISE(ABORT,'legacy_archived_account_locked'); END;

-- A dormant author may write ONLY inside its own not-yet-sealed offline
-- import batch. All other moderation/length/group/point checks stay active.
DROP TRIGGER post_write_guard;
CREATE TRIGGER post_write_guard BEFORE INSERT ON posts WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=NEW.author_id WHERE b.id=NEW.board_id AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND NEW.pinned=0)))
 AND NOT EXISTS(
  SELECT 1 FROM legacy_archived_members m JOIN legacy_import_batches x ON x.source=m.source JOIN boards b ON b.group_id=x.group_id JOIN legacy_import_items bi ON bi.source=x.source AND bi.kind='board' AND bi.target_id=b.id JOIN users u ON u.id=m.user_id
  WHERE m.user_id=NEW.author_id AND b.id=NEW.board_id AND u.active=0 AND u.role='member' AND u.password_hash='!legacy-archive-locked'
  AND NEW.pinned=0 AND NEW.secret=0 AND b.enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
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
  AND p.deleted=0 AND p.secret=0 AND b.enabled=1 AND b.comments_enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
 ) THEN RAISE(ABORT,'comment_forbidden') END;
END;
DROP TRIGGER group_post_insert;
CREATE TRIGGER group_post_insert BEFORE INSERT ON posts WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'post_forbidden'); END;
DROP TRIGGER group_comment_insert;
CREATE TRIGGER group_comment_insert BEFORE INSERT ON comments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'comment_forbidden'); END;
