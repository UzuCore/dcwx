-- v0.4: append-only point accounting, threaded comments and recoverable trash.
ALTER TABLE users ADD COLUMN point_balance INTEGER NOT NULL DEFAULT 0 CHECK(typeof(point_balance)='integer' AND point_balance BETWEEN 0 AND 1000000000);
ALTER TABLE boards ADD COLUMN write_points INTEGER NOT NULL DEFAULT 0 CHECK(typeof(write_points)='integer' AND write_points BETWEEN -1000 AND 1000);
ALTER TABLE boards ADD COLUMN comment_points INTEGER NOT NULL DEFAULT 0 CHECK(typeof(comment_points)='integer' AND comment_points BETWEEN -1000 AND 1000);
INSERT INTO settings(key,value) VALUES ('points_enabled','0'),('signup_points','0');
CREATE TABLE point_ledger (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 event_key TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN ('signup','post','comment','adjustment')),
 delta INTEGER NOT NULL CHECK(typeof(delta)='integer' AND delta<>0 AND delta BETWEEN -1000000 AND 1000000),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 160),
 balance_after INTEGER NOT NULL CHECK(typeof(balance_after)='integer' AND balance_after BETWEEN 0 AND 1000000000),
 actor_id INTEGER REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX point_ledger_user_idx ON point_ledger(user_id,id DESC);
CREATE TRIGGER point_guard BEFORE INSERT ON point_ledger BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND role='member') THEN RAISE(ABORT,'point_member') END;
 SELECT CASE WHEN (SELECT point_balance+NEW.delta FROM users WHERE id=NEW.user_id)<0 THEN RAISE(ABORT,'point_insufficient') END;
 SELECT CASE WHEN (SELECT point_balance+NEW.delta FROM users WHERE id=NEW.user_id)>1000000000 THEN RAISE(ABORT,'point_cap') END;
 SELECT CASE WHEN NEW.balance_after<>(SELECT point_balance+NEW.delta FROM users WHERE id=NEW.user_id) THEN RAISE(ABORT,'point_balance_mismatch') END;
END;
CREATE TRIGGER point_apply AFTER INSERT ON point_ledger BEGIN
 UPDATE users SET point_balance=NEW.balance_after WHERE id=NEW.user_id;
END;
CREATE TRIGGER point_no_update BEFORE UPDATE ON point_ledger BEGIN SELECT RAISE(ABORT,'point_immutable'); END;
CREATE TRIGGER point_no_delete BEFORE DELETE ON point_ledger BEGIN SELECT RAISE(ABORT,'point_immutable'); END;
CREATE TRIGGER post_write_guard BEFORE INSERT ON posts WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=NEW.author_id WHERE b.id=NEW.board_id AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND NEW.pinned=0))) THEN RAISE(ABORT,'post_forbidden') END;
END;
CREATE TRIGGER point_signup AFTER INSERT ON users WHEN NEW.role='member' AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT NEW.id,'signup:'||NEW.id,'signup',CAST(value AS INTEGER),'회원가입',NEW.point_balance+CAST(value AS INTEGER)
 FROM settings WHERE key='signup_points' AND CAST(value AS INTEGER) BETWEEN 1 AND 10000;
END;
CREATE TRIGGER point_post AFTER INSERT ON posts WHEN NEW.deleted=0 AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT u.id,'post:'||NEW.id,'post',b.write_points,'게시글 작성 #'||NEW.id,u.point_balance+b.write_points
 FROM users u JOIN boards b ON b.id=NEW.board_id WHERE u.id=NEW.author_id AND u.role='member' AND b.write_points<>0;
END;
CREATE TRIGGER point_comment AFTER INSERT ON comments WHEN NEW.deleted=0 AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT u.id,'comment:'||NEW.id,'comment',b.comment_points,'댓글 작성 #'||NEW.id,u.point_balance+b.comment_points
 FROM users u JOIN posts p ON p.id=NEW.post_id JOIN boards b ON b.id=p.board_id
 WHERE u.id=NEW.author_id AND u.role='member' AND b.comment_points<>0;
END;
ALTER TABLE comments ADD COLUMN parent_id INTEGER REFERENCES comments(id);
ALTER TABLE comments ADD COLUMN edited_at INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER comment_parent_guard BEFORE INSERT ON comments WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM comments WHERE id=NEW.parent_id AND post_id=NEW.post_id AND deleted=0 AND parent_id IS NULL) THEN RAISE(ABORT,'comment_parent') END;
END;
CREATE TRIGGER comment_parent_immutable BEFORE UPDATE OF parent_id,post_id,author_id ON comments BEGIN SELECT RAISE(ABORT,'comment_identity'); END;
CREATE TRIGGER comment_write_guard BEFORE INSERT ON comments WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.author_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND b.comments_enabled=1 AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.comment_level AND (p.secret=0 OR p.author_id=u.id)))
 ) THEN RAISE(ABORT,'comment_forbidden') END;
END;
ALTER TABLE posts ADD COLUMN trashed_at INTEGER;
ALTER TABLE attachments ADD COLUMN purge_after INTEGER;
CREATE INDEX posts_moderation_idx ON posts(deleted,id DESC);
CREATE INDEX attachments_purge_idx ON attachments(purge_after,id) WHERE state='active' AND purge_after IS NOT NULL;
DROP TRIGGER post_attachment_delete;
CREATE TRIGGER post_trash AFTER UPDATE OF deleted ON posts WHEN OLD.deleted=0 AND NEW.deleted=1 BEGIN
 UPDATE posts SET trashed_at=unixepoch() WHERE id=NEW.id;
 UPDATE attachments SET purge_after=unixepoch()+604800 WHERE post_id=NEW.id AND state='active';
END;
CREATE TRIGGER post_restore_guard BEFORE UPDATE OF deleted ON posts WHEN OLD.deleted=1 AND NEW.deleted=0 BEGIN
 SELECT CASE WHEN OLD.trashed_at IS NULL OR OLD.trashed_at+604800<=unixepoch() THEN RAISE(ABORT,'trash_expired') END;
END;
CREATE TRIGGER post_restore AFTER UPDATE OF deleted ON posts WHEN OLD.deleted=1 AND NEW.deleted=0 BEGIN
 UPDATE posts SET trashed_at=NULL WHERE id=NEW.id;
 UPDATE attachments SET purge_after=NULL WHERE post_id=NEW.id AND state='active';
END;
-- Moving a thread preserves IDs, comments, file keys and ledger history; never widen read/download visibility.
CREATE TRIGGER post_move_guard BEFORE UPDATE OF board_id ON posts WHEN OLD.board_id<>NEW.board_id BEGIN
 SELECT CASE WHEN OLD.deleted=1 OR NOT EXISTS(
 SELECT 1 FROM boards src JOIN boards dst ON dst.id=NEW.board_id
 WHERE src.id=OLD.board_id AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level
 AND dst.download_level>=src.download_level AND (src.enabled=1 OR dst.enabled=0)
 AND (dst.secret_mode=1 OR (dst.secret_mode=0 AND OLD.secret=0) OR (dst.secret_mode=2 AND OLD.secret=1))
 ) THEN RAISE(ABORT,'post_move_policy') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM attachments WHERE post_id=OLD.id AND state='pending') THEN RAISE(ABORT,'post_move_pending') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM attachments a JOIN boards b ON b.id=NEW.board_id WHERE a.post_id=OLD.id AND a.state='active' AND a.bytes>b.upload_bytes)
 OR (SELECT COUNT(*) FROM attachments WHERE post_id=OLD.id AND state='active')>(SELECT upload_count FROM boards WHERE id=NEW.board_id)
 THEN RAISE(ABORT,'post_move_files') END;
END;
