-- Explicit historical administrator correspondence. Does not grant any role.
CREATE TABLE legacy_review_admin_links (
 source TEXT NOT NULL,
 source_id TEXT NOT NULL,
 user_id INTEGER NOT NULL REFERENCES users(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 evidence_sha256 TEXT NOT NULL CHECK(length(evidence_sha256)=64 AND evidence_sha256 NOT GLOB '*[^0-9a-f]*'),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(source,source_id),
 UNIQUE(source,user_id),
 FOREIGN KEY(source,source_id) REFERENCES legacy_review_members(source,source_id)
) WITHOUT ROWID;
CREATE TRIGGER legacy_review_admin_guard BEFORE INSERT ON legacy_review_admin_links BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND active=1 AND role='admin' AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='admin' AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM legacy_review_members WHERE source=NEW.source AND source_id=NEW.source_id AND state='manual_review' AND json_extract(profile_json,'$.source_level')=10 AND json_array_length(profile_json,'$.reasons')=1 AND json_extract(profile_json,'$.reasons[0]')='source_privileged')
 OR EXISTS(SELECT 1 FROM legacy_review_identity_links WHERE source=NEW.source AND (source_id=NEW.source_id OR user_id=NEW.user_id))
 THEN RAISE(ABORT,'legacy_review_admin_denied') END;
END;
CREATE TRIGGER legacy_review_admin_immutable BEFORE UPDATE ON legacy_review_admin_links BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_identity_cross_guard BEFORE INSERT ON legacy_review_identity_links
 WHEN EXISTS(SELECT 1 FROM legacy_review_admin_links WHERE source=NEW.source AND (source_id=NEW.source_id OR user_id=NEW.user_id))
 BEGIN SELECT RAISE(ABORT,'legacy_review_identity_collision'); END;
-- Stale historical links must be re-reviewed when account identity changes.
-- The audit actor is the affected account, not necessarily the initiating admin.
CREATE TRIGGER legacy_review_account_change AFTER UPDATE OF username,email,password_hash,role,active,withdrawn_at,email_verified_at,created_at ON users
 WHEN NEW.username<>OLD.username COLLATE BINARY OR NEW.email<>OLD.email COLLATE BINARY OR NEW.password_hash<>OLD.password_hash OR NEW.role<>OLD.role OR NEW.active<>OLD.active OR NEW.withdrawn_at IS NOT OLD.withdrawn_at OR NEW.email_verified_at IS NOT OLD.email_verified_at OR NEW.created_at<>OLD.created_at
 BEGIN
 INSERT INTO audit_log(actor_id,action,target)
 SELECT NEW.id,'legacy.review.identity.invalidate',source||':'||source_id FROM legacy_review_identity_links WHERE user_id=NEW.id
 UNION ALL SELECT NEW.id,'legacy.review.identity.invalidate',source||':'||source_id FROM legacy_review_admin_links WHERE user_id=NEW.id;
 DELETE FROM legacy_review_identity_links WHERE user_id=NEW.id;
 DELETE FROM legacy_review_admin_links WHERE user_id=NEW.id;
END;
CREATE INDEX legacy_review_identity_user_idx ON legacy_review_identity_links(user_id,source);
CREATE INDEX legacy_review_admin_user_idx ON legacy_review_admin_links(user_id,source);

-- The normal service-table rehearsal remains private, including a partial batch.
-- Retain the reviewed source/identity provenance without storing credentials.
CREATE TABLE legacy_review_service_stages (
 source TEXT PRIMARY KEY REFERENCES legacy_import_batches(source),
 review_digest TEXT NOT NULL CHECK(length(review_digest)=64 AND review_digest NOT GLOB '*[^0-9a-f]*'),
 identity_digest TEXT NOT NULL CHECK(length(identity_digest)=64 AND identity_digest NOT GLOB '*[^0-9a-f]*'),
 source_boards INTEGER NOT NULL CHECK(source_boards BETWEEN 1 AND 20),
 source_posts INTEGER NOT NULL CHECK(source_posts BETWEEN 1 AND 5000),
 source_comments INTEGER NOT NULL CHECK(source_comments BETWEEN 0 AND 15000),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE TRIGGER legacy_review_service_guard BEFORE INSERT ON legacy_review_service_stages BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM legacy_import_batches x JOIN board_groups g ON g.id=x.group_id WHERE x.source=NEW.source AND g.members_only=1 AND x.board_count<=NEW.source_boards AND x.post_count<=NEW.source_posts AND x.comment_count<=NEW.source_comments AND NOT EXISTS(SELECT 1 FROM group_members WHERE group_id=g.id) AND NOT EXISTS(SELECT 1 FROM boards b WHERE b.group_id=g.id AND (b.enabled<>0 OR b.list_level<>10 OR b.read_level<>10 OR b.write_level<>10 OR b.comment_level<>10 OR b.download_level<>10 OR b.upload_count<>0 OR b.search_enabled<>0)))
 THEN RAISE(ABORT,'legacy_service_stage_denied') END;
END;
CREATE TRIGGER legacy_review_service_immutable BEFORE UPDATE ON legacy_review_service_stages BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_service_delete_hold BEFORE DELETE ON legacy_review_service_stages BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_batch_hold BEFORE UPDATE OF group_id,digest,board_count,post_count,comment_count ON legacy_import_batches
 WHEN EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=OLD.source)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_board_hold BEFORE UPDATE OF enabled,group_id,slug,list_level,read_level,write_level,comment_level,download_level,upload_count,search_enabled ON boards
 WHEN (NEW.enabled<>0 OR NEW.group_id<>OLD.group_id OR NEW.slug<>OLD.slug OR NEW.list_level<>10 OR NEW.read_level<>10 OR NEW.write_level<>10 OR NEW.comment_level<>10 OR NEW.download_level<>10 OR NEW.upload_count<>0 OR NEW.search_enabled<>0)
 AND EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=OLD.group_id OR x.group_id=NEW.group_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_group_hold BEFORE UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>1 AND EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_group_member_hold BEFORE INSERT ON group_members
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=NEW.group_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_post_hold BEFORE INSERT ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=NEW.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id OR b.id=NEW.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_comment_hold BEFORE INSERT ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=NEW.post_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_board_insert_hold BEFORE INSERT ON boards
 WHEN EXISTS(SELECT 1 FROM legacy_import_batches x JOIN legacy_review_service_stages s ON s.source=x.source WHERE x.group_id=NEW.group_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_post_edit_hold BEFORE UPDATE OF author_id,title,body,body_html,secret,pinned,deleted,created_at,updated_at ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_post_delete_hold BEFORE DELETE ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_comment_edit_hold BEFORE UPDATE ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=OLD.post_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_comment_delete_hold BEFORE DELETE ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=OLD.post_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_item_hold BEFORE DELETE ON legacy_import_items
 WHEN EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=OLD.source)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_service_item_insert_hold BEFORE INSERT ON legacy_import_items
 WHEN EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=NEW.source)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
