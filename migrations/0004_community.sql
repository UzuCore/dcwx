-- Additive migration: existing posts, users, boards and files are preserved.
ALTER TABLE boards ADD COLUMN secret_mode INTEGER NOT NULL DEFAULT 1 CHECK(secret_mode IN (0,1,2));
ALTER TABLE boards ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 1 CHECK(comments_enabled IN (0,1));
ALTER TABLE boards ADD COLUMN good_enabled INTEGER NOT NULL DEFAULT 1 CHECK(good_enabled IN (0,1));
ALTER TABLE boards ADD COLUMN bad_enabled INTEGER NOT NULL DEFAULT 0 CHECK(bad_enabled IN (0,1));
ALTER TABLE boards ADD COLUMN scrap_enabled INTEGER NOT NULL DEFAULT 1 CHECK(scrap_enabled IN (0,1));
ALTER TABLE boards ADD COLUMN upload_level INTEGER NOT NULL DEFAULT 2 CHECK(upload_level BETWEEN 1 AND 10);
ALTER TABLE boards ADD COLUMN upload_count INTEGER NOT NULL DEFAULT 10 CHECK(upload_count BETWEEN 0 AND 10);
ALTER TABLE boards ADD COLUMN upload_bytes INTEGER NOT NULL DEFAULT 20000000 CHECK(upload_bytes BETWEEN 1 AND 20000000);
ALTER TABLE posts ADD COLUMN secret INTEGER NOT NULL DEFAULT 0 CHECK(secret IN (0,1));
ALTER TABLE posts ADD COLUMN good_count INTEGER NOT NULL DEFAULT 0 CHECK(good_count>=0);
ALTER TABLE posts ADD COLUMN bad_count INTEGER NOT NULL DEFAULT 0 CHECK(bad_count>=0);
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '' CHECK(length(bio)<=500);
ALTER TABLE users ADD COLUMN profile_public INTEGER NOT NULL DEFAULT 0 CHECK(profile_public IN (0,1));
CREATE INDEX users_active_level_idx ON users(active,level,id DESC);
CREATE TABLE post_reactions (
 post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind INTEGER NOT NULL CHECK(kind IN (1,-1)),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 PRIMARY KEY(post_id,user_id)
) WITHOUT ROWID;
CREATE TRIGGER reaction_guard BEFORE INSERT ON post_reactions BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.user_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND p.author_id<>NEW.user_id AND p.secret=0
 AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level))
 AND ((NEW.kind=1 AND b.good_enabled=1) OR (NEW.kind=-1 AND b.bad_enabled=1))
 ) THEN RAISE(ABORT,'reaction_forbidden') END;
END;
CREATE TRIGGER reaction_insert AFTER INSERT ON post_reactions BEGIN
 UPDATE posts SET good_count=good_count+(NEW.kind=1),bad_count=bad_count+(NEW.kind=-1) WHERE id=NEW.post_id;
END;
CREATE TRIGGER reaction_delete AFTER DELETE ON post_reactions BEGIN
 UPDATE posts SET good_count=good_count-(OLD.kind=1),bad_count=bad_count-(OLD.kind=-1) WHERE id=OLD.post_id;
END;
CREATE TRIGGER reaction_immutable BEFORE UPDATE ON post_reactions BEGIN
 SELECT RAISE(ABORT,'reaction_immutable');
END;
CREATE TABLE scraps (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 PRIMARY KEY(user_id,post_id)
) WITHOUT ROWID;
CREATE INDEX scraps_post_idx ON scraps(post_id);
CREATE TRIGGER scrap_guard BEFORE INSERT ON scraps BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.user_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND b.scrap_enabled=1 AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND (p.secret=0 OR p.author_id=u.id)))
 ) THEN RAISE(ABORT,'scrap_forbidden') END;
 SELECT CASE WHEN (SELECT COUNT(*) FROM scraps WHERE user_id=NEW.user_id)>=500 THEN RAISE(ABORT,'scrap_limit') END;
END;
-- Privacy is fixed at creation; edits cannot accidentally expose a private thread.
CREATE TRIGGER post_secret_immutable BEFORE UPDATE OF secret ON posts WHEN OLD.secret<>NEW.secret BEGIN
 SELECT RAISE(ABORT,'post_secret_immutable');
END;
CREATE TRIGGER post_secret_guard BEFORE INSERT ON posts BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND (b.secret_mode=1 OR (b.secret_mode=0 AND NEW.secret=0) OR (b.secret_mode=2 AND NEW.secret=1))) THEN RAISE(ABORT,'post_secret_policy') END;
END;
CREATE TRIGGER attachment_board_limit BEFORE INSERT ON attachments
WHEN EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND deleted=0) BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.uploader_id
 WHERE p.id=NEW.post_id AND p.deleted=0 AND NEW.bytes<=b.upload_bytes AND u.active=1
 AND (u.role='admin' OR (b.enabled=1 AND u.id=p.author_id AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND u.level>=b.upload_level))
 AND (b.upload_count=10 OR (SELECT COUNT(*) FROM attachments WHERE post_id=NEW.post_id)<b.upload_count)
 ) THEN RAISE(ABORT,'attachment_board_limit') END;
END;
INSERT INTO settings(key,value) VALUES ('default_member_level','2');
