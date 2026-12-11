-- v0.5: private messages, bounded notifications and administrator text copies.
ALTER TABLE users ADD COLUMN receive_messages INTEGER NOT NULL DEFAULT 1 CHECK(receive_messages IN (0,1));
ALTER TABLE users ADD COLUMN receive_notifications INTEGER NOT NULL DEFAULT 1 CHECK(receive_notifications IN (0,1));
INSERT INTO settings(key,value) VALUES ('messages_enabled','1'),('notifications_enabled','1');
CREATE TABLE message_blocks (
 user_id INTEGER NOT NULL REFERENCES users(id),
 blocked_user_id INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 PRIMARY KEY(user_id,blocked_user_id),
 CHECK(user_id<>blocked_user_id)
) WITHOUT ROWID;
CREATE TRIGGER message_block_cap BEFORE INSERT ON message_blocks
WHEN NOT EXISTS(SELECT 1 FROM message_blocks WHERE user_id=NEW.user_id AND blocked_user_id=NEW.blocked_user_id) BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM message_blocks WHERE user_id=NEW.user_id LIMIT 1 OFFSET 99) THEN RAISE(ABORT,'message_block_cap') END;
END;
CREATE TABLE messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 sender_id INTEGER NOT NULL REFERENCES users(id),
 recipient_id INTEGER NOT NULL REFERENCES users(id),
 request_key TEXT NOT NULL UNIQUE,
 subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 100),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
 sender_deleted INTEGER NOT NULL DEFAULT 0 CHECK(sender_deleted IN (0,1)),
 recipient_deleted INTEGER NOT NULL DEFAULT 0 CHECK(recipient_deleted IN (0,1)),
 read_at INTEGER,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 expires_at INTEGER NOT NULL DEFAULT (unixepoch()+7776000),
 CHECK(sender_id<>recipient_id)
);
CREATE INDEX messages_inbox_idx ON messages(recipient_id,id DESC) WHERE recipient_deleted=0;
CREATE INDEX messages_outbox_idx ON messages(sender_id,id DESC) WHERE sender_deleted=0;
CREATE INDEX messages_expiry_idx ON messages(expires_at,id);
CREATE TRIGGER message_guard BEFORE INSERT ON messages BEGIN
 SELECT CASE WHEN (SELECT value FROM settings WHERE key='messages_enabled')<>'1'
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.sender_id AND active=1)
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.recipient_id AND active=1 AND receive_messages=1)
 OR EXISTS(SELECT 1 FROM message_blocks WHERE user_id=NEW.recipient_id AND blocked_user_id=NEW.sender_id)
 OR EXISTS(SELECT 1 FROM message_blocks WHERE user_id=NEW.sender_id AND blocked_user_id=NEW.recipient_id)
 OR NEW.sender_id=NEW.recipient_id
 THEN RAISE(ABORT,'message_unavailable') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM messages WHERE sender_id=NEW.sender_id AND sender_deleted=0 LIMIT 1 OFFSET 499)
 OR EXISTS(SELECT 1 FROM messages WHERE recipient_id=NEW.recipient_id AND recipient_deleted=0 LIMIT 1 OFFSET 499)
 THEN RAISE(ABORT,'message_unavailable') END;
END;
CREATE TRIGGER message_identity BEFORE UPDATE OF sender_id,recipient_id,request_key,subject,body,created_at,expires_at ON messages BEGIN
 SELECT RAISE(ABORT,'message_identity');
END;
CREATE TRIGGER message_delete_both AFTER UPDATE OF sender_deleted,recipient_deleted ON messages
WHEN NEW.sender_deleted=1 AND NEW.recipient_deleted=1 BEGIN
 DELETE FROM messages WHERE id=NEW.id;
END;
CREATE TABLE notifications (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id),
 comment_id INTEGER NOT NULL REFERENCES comments(id),
 kind TEXT NOT NULL CHECK(kind IN ('comment','reply')),
 read_at INTEGER,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 expires_at INTEGER NOT NULL DEFAULT (unixepoch()+2592000),
 UNIQUE(user_id,comment_id)
);
CREATE INDEX notifications_user_idx ON notifications(user_id,id DESC);
CREATE INDEX notifications_expiry_idx ON notifications(expires_at,id);
CREATE TRIGGER notification_cap AFTER INSERT ON notifications BEGIN
 DELETE FROM notifications WHERE id=(SELECT id FROM notifications WHERE user_id=NEW.user_id ORDER BY id DESC LIMIT 1 OFFSET 200);
END;
-- Resolve eligible recipients at write time; read permissions are checked again on every display.
CREATE TRIGGER notify_comment AFTER INSERT ON comments WHEN NEW.deleted=0 AND (SELECT value FROM settings WHERE key='notifications_enabled')='1' BEGIN
 INSERT INTO notifications(user_id,comment_id,kind)
 SELECT u.id,NEW.id,CASE WHEN parent.author_id=u.id THEN 'reply' ELSE 'comment' END
 FROM posts p JOIN boards b ON b.id=p.board_id
 LEFT JOIN comments parent ON parent.id=NEW.parent_id
 JOIN users u ON u.id IN (p.author_id,parent.author_id)
 WHERE p.id=NEW.post_id AND p.deleted=0 AND u.id<>NEW.author_id AND u.active=1 AND u.receive_notifications=1
 AND (u.role='admin' OR (b.enabled=1 AND u.level>=b.list_level AND u.level>=b.read_level AND (p.secret=0 OR p.author_id=u.id)));
END;
ALTER TABLE posts ADD COLUMN copied_from INTEGER REFERENCES posts(id);
ALTER TABLE posts ADD COLUMN copy_request TEXT;
CREATE UNIQUE INDEX posts_copy_request_idx ON posts(copy_request) WHERE copy_request IS NOT NULL;
CREATE TRIGGER post_copy_guard BEFORE INSERT ON posts WHEN NEW.copied_from IS NOT NULL OR NEW.copy_request IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.copied_from IS NULL OR NEW.copy_request IS NULL OR NEW.deleted<>0 OR NEW.secret<>0 OR NEW.pinned<>0 OR NEW.category<>''
 OR NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards src ON src.id=p.board_id JOIN boards dst ON dst.id=NEW.board_id
 JOIN users actor ON actor.id=NEW.author_id
 WHERE p.id=NEW.copied_from AND p.deleted=0 AND p.secret=0 AND p.title=NEW.title AND p.body=NEW.body
 AND actor.role='admin' AND actor.active=1 AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level
 AND dst.download_level>=src.download_level AND (src.enabled=1 OR dst.enabled=0) AND dst.secret_mode<>2
 ) THEN RAISE(ABORT,'post_copy_policy') END;
END;
CREATE TRIGGER post_copy_immutable BEFORE UPDATE OF copied_from,copy_request ON posts BEGIN SELECT RAISE(ABORT,'post_copy_identity'); END;
CREATE TRIGGER post_copy_audit AFTER INSERT ON posts WHEN NEW.copied_from IS NOT NULL BEGIN
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.author_id,'post.copy',NEW.copied_from||'->'||NEW.id);
END;
