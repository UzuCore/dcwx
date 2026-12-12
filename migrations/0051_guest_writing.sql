-- Guest authors are per-content credentials, never login accounts.
ALTER TABLE boards ADD COLUMN guest_write INTEGER NOT NULL DEFAULT 0 CHECK(guest_write IN(0,1));
ALTER TABLE boards ADD COLUMN guest_comment INTEGER NOT NULL DEFAULT 0 CHECK(guest_comment IN(0,1));
ALTER TABLE posts ADD COLUMN guest_name TEXT NOT NULL DEFAULT '' CHECK(length(guest_name)<=40);
ALTER TABLE posts ADD COLUMN guest_password_hash TEXT NOT NULL DEFAULT '' CHECK(length(guest_password_hash)<=118);
CREATE TRIGGER posts_guest_identity_insert BEFORE INSERT ON posts BEGIN
 SELECT CASE WHEN (NEW.author_id=-1 AND (NOT(length(trim(NEW.guest_name)) BETWEEN 1 AND 40 AND length(NEW.guest_password_hash)=118 AND substr(NEW.guest_password_hash,1,21)='pbkdf2-sha256$100000$') OR NEW.secret<>0 OR NEW.deleted<>0 OR NEW.pinned<>0 OR NEW.parent_post_id IS NOT NULL OR NEW.copied_from IS NOT NULL)) OR (NEW.author_id<>-1 AND (NEW.guest_name<>'' OR NEW.guest_password_hash<>'')) THEN RAISE(ABORT,'guest_identity') END;
 INSERT INTO users(id,username,email,display_name,password_hash,role,level,active,created_at) SELECT -1,'!guest-writer','guest-writer@invalid.invalid','Guest','!guest-locked','member',1,0,0 WHERE NEW.author_id=-1 ON CONFLICT(id) DO NOTHING;
END;
CREATE TRIGGER posts_guest_identity_update BEFORE UPDATE OF author_id,guest_name,guest_password_hash,secret ON posts WHEN OLD.author_id=-1 OR NEW.author_id=-1 OR NEW.guest_name<>'' OR NEW.guest_password_hash<>'' BEGIN
 SELECT CASE WHEN NEW.author_id<>OLD.author_id OR NEW.guest_name<>OLD.guest_name OR NEW.guest_password_hash<>OLD.guest_password_hash OR NEW.secret<>OLD.secret THEN RAISE(ABORT,'guest_identity') END;
END;
ALTER TABLE comments ADD COLUMN guest_name TEXT NOT NULL DEFAULT '' CHECK(length(guest_name)<=40);
ALTER TABLE comments ADD COLUMN guest_password_hash TEXT NOT NULL DEFAULT '' CHECK(length(guest_password_hash)<=118);
CREATE TRIGGER comments_guest_identity_insert BEFORE INSERT ON comments BEGIN
 SELECT CASE WHEN (NEW.author_id=-1 AND (NOT(length(trim(NEW.guest_name)) BETWEEN 1 AND 40 AND length(NEW.guest_password_hash)=118 AND substr(NEW.guest_password_hash,1,21)='pbkdf2-sha256$100000$') OR NEW.secret<>0 OR NEW.deleted<>0)) OR (NEW.author_id<>-1 AND (NEW.guest_name<>'' OR NEW.guest_password_hash<>'')) THEN RAISE(ABORT,'guest_identity') END;
 INSERT INTO users(id,username,email,display_name,password_hash,role,level,active,created_at) SELECT -1,'!guest-writer','guest-writer@invalid.invalid','Guest','!guest-locked','member',1,0,0 WHERE NEW.author_id=-1 ON CONFLICT(id) DO NOTHING;
END;
CREATE TRIGGER comments_guest_identity_update BEFORE UPDATE OF author_id,guest_name,guest_password_hash,secret ON comments WHEN OLD.author_id=-1 OR NEW.author_id=-1 OR NEW.guest_name<>'' OR NEW.guest_password_hash<>'' BEGIN
 SELECT CASE WHEN NEW.author_id<>OLD.author_id OR NEW.guest_name<>OLD.guest_name OR NEW.guest_password_hash<>OLD.guest_password_hash OR NEW.secret<>OLD.secret THEN RAISE(ABORT,'guest_identity') END;
END;
-- NEW.rowid is undefined for automatic rowid allocation in BEFORE INSERT.
CREATE TRIGGER guest_account_insert AFTER INSERT ON users WHEN (NEW.id=-1 AND NOT(NEW.username='!guest-writer' AND NEW.email='guest-writer@invalid.invalid' AND NEW.password_hash='!guest-locked' AND NEW.active=0 AND NEW.role='member' AND NEW.level=1)) OR (NEW.id<>-1 AND (NEW.username='!guest-writer' COLLATE NOCASE OR NEW.email='guest-writer@invalid.invalid' COLLATE NOCASE)) BEGIN SELECT RAISE(ABORT,'guest_account_locked'); END;
CREATE TRIGGER guest_account_update BEFORE UPDATE ON users WHEN OLD.id=-1 OR NEW.id=-1 OR NEW.username='!guest-writer' COLLATE NOCASE OR NEW.email='guest-writer@invalid.invalid' COLLATE NOCASE BEGIN SELECT RAISE(ABORT,'guest_account_locked'); END;
CREATE TRIGGER guest_account_delete BEFORE DELETE ON users WHEN OLD.id=-1 BEGIN SELECT RAISE(ABORT,'guest_account_locked'); END;
CREATE TRIGGER guest_session_denied BEFORE INSERT ON sessions WHEN NEW.user_id=-1 BEGIN SELECT RAISE(ABORT,'guest_account_locked'); END;
DROP TRIGGER point_signup;
CREATE TRIGGER point_signup AFTER INSERT ON users WHEN NEW.id<>-1 AND NEW.role='member' AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT NEW.id,'signup:'||NEW.id,'signup',CAST(value AS INTEGER),'회원가입',NEW.point_balance+CAST(value AS INTEGER)
 FROM settings WHERE key='signup_points' AND CAST(value AS INTEGER) BETWEEN 1 AND 10000;
END;
DROP TRIGGER point_post;
CREATE TRIGGER point_post AFTER INSERT ON posts WHEN NEW.author_id<>-1 AND NEW.deleted=0 AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT u.id,'post:'||NEW.id,'post',b.write_points,'게시글 작성 #'||NEW.id,u.point_balance+b.write_points
 FROM users u JOIN boards b ON b.id=NEW.board_id WHERE u.id=NEW.author_id AND u.role='member' AND b.write_points<>0;
END;
DROP TRIGGER point_comment;
CREATE TRIGGER point_comment AFTER INSERT ON comments WHEN NEW.author_id<>-1 AND NEW.deleted=0 AND (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT u.id,'comment:'||NEW.id,'comment',b.comment_points,'댓글 작성 #'||NEW.id,u.point_balance+b.comment_points
 FROM users u JOIN posts p ON p.id=NEW.post_id JOIN boards b ON b.id=p.board_id
 WHERE u.id=NEW.author_id AND u.role='member' AND b.comment_points<>0;
END;
DROP TRIGGER post_antiflood;
CREATE TRIGGER post_antiflood BEFORE INSERT ON posts
WHEN NEW.author_id<>-1 AND NEW.deleted=0 AND (SELECT spam_enabled FROM moderation_policy WHERE id=1)=1 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.author_id AND role='member') BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM (SELECT created_at,body FROM posts WHERE author_id=NEW.author_id ORDER BY id DESC LIMIT 1) last
 WHERE last.created_at>unixepoch()-10 OR (last.created_at>unixepoch()-120 AND last.body=NEW.body))
 THEN RAISE(ABORT,'moderation_flood') END;
END;
DROP TRIGGER comment_antiflood;
CREATE TRIGGER comment_antiflood BEFORE INSERT ON comments
WHEN NEW.author_id<>-1 AND NEW.deleted=0 AND (SELECT spam_enabled FROM moderation_policy WHERE id=1)=1 AND EXISTS(SELECT 1 FROM users WHERE id=NEW.author_id AND role='member') BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM (SELECT created_at,body FROM comments WHERE author_id=NEW.author_id ORDER BY id DESC LIMIT 1) last
 WHERE last.created_at>unixepoch()-5 OR (last.created_at>unixepoch()-120 AND last.body=NEW.body))
 THEN RAISE(ABORT,'moderation_flood') END;
END;
DROP TRIGGER post_write_guard;
CREATE TRIGGER post_write_guard BEFORE INSERT ON posts WHEN NEW.deleted=0 BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN users u ON u.id=NEW.author_id WHERE b.id=NEW.board_id AND u.active=1 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level AND NEW.pinned=0)))
 AND NOT EXISTS(
  SELECT 1 FROM legacy_archived_members m JOIN legacy_import_batches x ON x.source=m.source JOIN boards b ON b.group_id=x.group_id JOIN legacy_import_items bi ON bi.source=x.source AND bi.kind='board' AND bi.target_id=b.id JOIN users u ON u.id=m.user_id
  WHERE m.user_id=NEW.author_id AND b.id=NEW.board_id AND u.active=0 AND u.role='member' AND u.password_hash='!legacy-archive-locked'
  AND NEW.pinned=0 AND (NEW.secret=0 OR x.complete_archive=1) AND b.enabled=1 AND b.upload_count=0 AND b.write_points=0 AND b.comment_points=0
  AND NOT EXISTS(SELECT 1 FROM legacy_review_service_stages WHERE source=x.source)
 ) AND NOT EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND NEW.author_id=-1 AND NEW.secret=0 AND NEW.pinned=0 AND b.secret_mode<>2 AND b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND b.guest_write=1 AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=0) AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0') AND length(NEW.body) BETWEEN b.body_min AND b.body_max) THEN RAISE(ABORT,'post_forbidden') END;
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
 ) AND NOT EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id WHERE p.id=NEW.post_id AND p.deleted=0 AND p.secret=0 AND NEW.author_id=-1 AND NEW.secret=0 AND b.comments_enabled=1 AND b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND b.guest_comment=1 AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=0) AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0') AND length(NEW.body) BETWEEN 1 AND 3000) THEN RAISE(ABORT,'comment_forbidden') END;
END;
