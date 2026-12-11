-- Private offline full-content staging. Never exposed as ordinary posts.
CREATE TABLE legacy_review_batches (
 source TEXT PRIMARY KEY CHECK(length(source) BETWEEN 2 AND 30),
 snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64 AND snapshot_sha256 NOT GLOB '*[^0-9a-f]*'),
 review_sha256 TEXT NOT NULL CHECK(length(review_sha256)=64 AND review_sha256 NOT GLOB '*[^0-9a-f]*'),
 roster_sha256 TEXT NOT NULL CHECK(length(roster_sha256)=64 AND roster_sha256 NOT GLOB '*[^0-9a-f]*'),
 attachment_manifest_sha256 TEXT NOT NULL CHECK(length(attachment_manifest_sha256)=64 AND attachment_manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 image_manifest_sha256 TEXT NOT NULL CHECK(length(image_manifest_sha256)=64 AND image_manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
 digest TEXT NOT NULL CHECK(length(digest)=64 AND digest NOT GLOB '*[^0-9a-f]*'),
 group_id INTEGER NOT NULL UNIQUE REFERENCES board_groups(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 board_count INTEGER NOT NULL CHECK(board_count BETWEEN 1 AND 20),
 member_count INTEGER NOT NULL CHECK(member_count BETWEEN 1 AND 5000),
 post_count INTEGER NOT NULL CHECK(post_count BETWEEN 1 AND 5000),
 comment_count INTEGER NOT NULL CHECK(comment_count BETWEEN 0 AND 15000),
 attachment_count INTEGER NOT NULL CHECK(attachment_count BETWEEN 0 AND 20000),
 image_count INTEGER NOT NULL CHECK(image_count BETWEEN 0 AND 2000),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
) WITHOUT ROWID;
CREATE TRIGGER legacy_review_batch_guard BEFORE INSERT ON legacy_review_batches BEGIN
 SELECT CASE WHEN (SELECT COUNT(*) FROM legacy_review_batches)>=5
 OR EXISTS(SELECT 1 FROM legacy_import_batches WHERE source=NEW.source)
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND active=1 AND role='admin' AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM board_groups WHERE id=NEW.group_id AND members_only=1)
 OR EXISTS(SELECT 1 FROM group_members WHERE group_id=NEW.group_id)
 THEN RAISE(ABORT,'legacy_review_batch_denied') END;
END;
CREATE TABLE legacy_review_boards (
 source TEXT NOT NULL REFERENCES legacy_review_batches(source),
 source_id TEXT NOT NULL,
 board_id INTEGER NOT NULL UNIQUE REFERENCES boards(id),
 policy_json TEXT NOT NULL CHECK(json_valid(policy_json)),
 notice_json TEXT NOT NULL CHECK(json_valid(notice_json)),
 PRIMARY KEY(source,source_id),
 UNIQUE(source,board_id)
) WITHOUT ROWID;
CREATE TRIGGER legacy_review_board_guard BEFORE INSERT ON legacy_review_boards BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN legacy_review_batches x ON x.source=NEW.source AND x.group_id=b.group_id WHERE b.id=NEW.board_id AND b.enabled=0 AND b.list_level=10 AND b.read_level=10 AND b.write_level=10 AND b.comment_level=10 AND b.download_level=10 AND b.upload_count=0 AND b.search_enabled=0)
 OR EXISTS(SELECT 1 FROM posts WHERE board_id=NEW.board_id)
 THEN RAISE(ABORT,'legacy_review_board_denied') END;
END;
CREATE TABLE legacy_review_members (
 source TEXT NOT NULL REFERENCES legacy_review_batches(source),
 source_id TEXT NOT NULL CHECK(length(source_id) BETWEEN 1 AND 80),
 source_no INTEGER NOT NULL CHECK(source_no>0),
 profile_json TEXT NOT NULL CHECK(json_valid(profile_json)),
 state TEXT NOT NULL CHECK(state IN('identity_verification_required','manual_review')),
 PRIMARY KEY(source,source_id),
 UNIQUE(source,source_no)
) WITHOUT ROWID;
CREATE TABLE legacy_review_identity_links (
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
CREATE TRIGGER legacy_review_identity_guard BEFORE INSERT ON legacy_review_identity_links BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor_id AND active=1 AND role='admin' AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM legacy_review_members WHERE source=NEW.source AND source_id=NEW.source_id AND state='identity_verification_required')
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member' AND withdrawn_at IS NULL AND email_verified_at IS NOT NULL)
 THEN RAISE(ABORT,'legacy_review_identity_denied') END;
END;
CREATE TABLE legacy_review_posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL,
 external_id TEXT NOT NULL,
 board_id INTEGER NOT NULL,
 source_author TEXT NOT NULL,
 source_body_sha256 TEXT NOT NULL CHECK(length(source_body_sha256)=64 AND source_body_sha256 NOT GLOB '*[^0-9a-f]*'),
 source_body TEXT NOT NULL,
 preview_json TEXT NOT NULL CHECK(json_valid(preview_json)),
 secret INTEGER NOT NULL CHECK(secret IN(0,1)),
 UNIQUE(source,external_id),
 UNIQUE(source,id),
 FOREIGN KEY(source,board_id) REFERENCES legacy_review_boards(source,board_id),
 FOREIGN KEY(source,source_author) REFERENCES legacy_review_members(source,source_id)
);
CREATE INDEX legacy_review_posts_board_idx ON legacy_review_posts(board_id,id);
CREATE TABLE legacy_review_comments (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL,
 external_id TEXT NOT NULL,
 post_id INTEGER NOT NULL,
 parent_id INTEGER,
 source_author TEXT NOT NULL,
 source_body_sha256 TEXT NOT NULL CHECK(length(source_body_sha256)=64 AND source_body_sha256 NOT GLOB '*[^0-9a-f]*'),
 source_body TEXT NOT NULL,
 review_json TEXT NOT NULL CHECK(json_valid(review_json)),
 depth INTEGER NOT NULL CHECK(depth BETWEEN 0 AND 10),
 secret INTEGER NOT NULL CHECK(secret IN(0,1)),
 UNIQUE(source,external_id),
 UNIQUE(source,post_id,id),
 FOREIGN KEY(source,post_id) REFERENCES legacy_review_posts(source,id),
 FOREIGN KEY(source,post_id,parent_id) REFERENCES legacy_review_comments(source,post_id,id),
 FOREIGN KEY(source,source_author) REFERENCES legacy_review_members(source,source_id)
);
CREATE INDEX legacy_review_comments_post_idx ON legacy_review_comments(post_id,id);
CREATE TRIGGER legacy_review_comment_guard BEFORE INSERT ON legacy_review_comments BEGIN
 SELECT CASE WHEN (NEW.depth=0 AND NEW.parent_id IS NOT NULL) OR
 (NEW.depth>0 AND NOT EXISTS(SELECT 1 FROM legacy_review_comments WHERE id=NEW.parent_id AND post_id=NEW.post_id AND source=NEW.source AND depth=NEW.depth-1))
 THEN RAISE(ABORT,'legacy_review_comment_parent') END;
END;
CREATE TABLE legacy_review_files (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL,
 post_id INTEGER NOT NULL,
 source_write TEXT NOT NULL,
 slot INTEGER NOT NULL CHECK(slot>=0),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 268435456),
 reference_json TEXT NOT NULL CHECK(json_valid(reference_json)),
 UNIQUE(source,source_write,slot),
 FOREIGN KEY(source,post_id) REFERENCES legacy_review_posts(source,id)
);
CREATE INDEX legacy_review_files_post_idx ON legacy_review_files(post_id,id);
CREATE TRIGGER legacy_review_file_guard BEFORE INSERT ON legacy_review_files BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM legacy_review_posts WHERE source=NEW.source AND id=NEW.post_id AND external_id=NEW.source_write)
 AND NOT EXISTS(SELECT 1 FROM legacy_review_comments WHERE source=NEW.source AND post_id=NEW.post_id AND external_id=NEW.source_write)
 THEN RAISE(ABORT,'legacy_review_file_parent') END;
END;
CREATE TABLE legacy_review_images (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 source TEXT NOT NULL,
 post_id INTEGER NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal>=1),
 status TEXT NOT NULL CHECK(status IN('copied_hash_verified','missing','unsafe_or_unreadable','size_limit','budget_limit','unsupported_signature','unresolved_image')),
 sha256 TEXT CHECK(sha256 IS NULL OR (length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
 bytes INTEGER CHECK(bytes IS NULL OR bytes BETWEEN 1 AND 20000000),
 reference_json TEXT NOT NULL CHECK(json_valid(reference_json)),
 CHECK((status='copied_hash_verified' AND sha256 IS NOT NULL AND bytes IS NOT NULL) OR (status<>'copied_hash_verified' AND sha256 IS NULL AND bytes IS NULL)),
 UNIQUE(source,post_id,ordinal),
 FOREIGN KEY(source,post_id) REFERENCES legacy_review_posts(source,id)
);
CREATE INDEX legacy_review_images_post_idx ON legacy_review_images(post_id,id);
-- No publication, membership grants, or ordinary posts in a held board.
CREATE TRIGGER legacy_review_board_hold BEFORE UPDATE OF group_id,slug,enabled,list_level,read_level,write_level,comment_level,download_level,upload_count,search_enabled ON boards
 WHEN EXISTS(SELECT 1 FROM legacy_review_boards WHERE board_id=OLD.id)
 AND (NEW.group_id<>OLD.group_id OR NEW.slug<>OLD.slug OR NEW.enabled<>0 OR NEW.list_level<>10 OR NEW.read_level<>10 OR NEW.write_level<>10 OR NEW.comment_level<>10 OR NEW.download_level<>10 OR NEW.upload_count<>0 OR NEW.search_enabled<>0)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_group_hold BEFORE UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>1 AND EXISTS(SELECT 1 FROM legacy_review_batches WHERE group_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_group_member_hold BEFORE INSERT ON group_members
 WHEN EXISTS(SELECT 1 FROM legacy_review_batches WHERE group_id=NEW.group_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_post_hold BEFORE INSERT ON posts
 WHEN EXISTS(SELECT 1 FROM legacy_review_boards WHERE board_id=NEW.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND EXISTS(SELECT 1 FROM legacy_review_boards WHERE board_id=NEW.board_id)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
-- Review tables are immutable except for explicit, separately audited identity links.
CREATE TRIGGER legacy_review_batch_immutable BEFORE UPDATE ON legacy_review_batches BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_board_immutable BEFORE UPDATE ON legacy_review_boards BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_member_immutable BEFORE UPDATE ON legacy_review_members BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_post_immutable BEFORE UPDATE ON legacy_review_posts BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_comment_immutable BEFORE UPDATE ON legacy_review_comments BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_file_immutable BEFORE UPDATE ON legacy_review_files BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_image_immutable BEFORE UPDATE ON legacy_review_images BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_identity_immutable BEFORE UPDATE ON legacy_review_identity_links BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_review_batch_delete_hold BEFORE DELETE ON legacy_review_batches BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_board_delete_hold BEFORE DELETE ON legacy_review_boards BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_member_delete_hold BEFORE DELETE ON legacy_review_members BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_post_delete_hold BEFORE DELETE ON legacy_review_posts BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_comment_delete_hold BEFORE DELETE ON legacy_review_comments BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_file_delete_hold BEFORE DELETE ON legacy_review_files BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_image_delete_hold BEFORE DELETE ON legacy_review_images BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_review_other_import_guard BEFORE INSERT ON legacy_import_batches
 WHEN EXISTS(SELECT 1 FROM legacy_review_batches WHERE source=NEW.source)
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
