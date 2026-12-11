-- Additive, default-compatible community features. Existing rows remain intact.
ALTER TABLE site_content ADD COLUMN parent_id INTEGER REFERENCES site_content(id);
CREATE INDEX site_menu_children_idx ON site_content(parent_id,id) WHERE kind='menu' AND parent_id IS NOT NULL;
CREATE TRIGGER site_menu_parent_insert BEFORE INSERT ON site_content WHEN NEW.parent_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.kind<>'menu' OR NEW.id=NEW.parent_id OR NOT EXISTS(SELECT 1 FROM site_content p WHERE p.id=NEW.parent_id AND p.kind='menu' AND p.parent_id IS NULL) THEN RAISE(ABORT,'menu_parent_invalid') END;
END;
CREATE TRIGGER site_menu_parent_update BEFORE UPDATE OF parent_id ON site_content WHEN NEW.parent_id IS NOT OLD.parent_id BEGIN
 SELECT CASE WHEN NEW.parent_id IS NOT NULL AND (NEW.kind<>'menu' OR NEW.parent_id=NEW.id OR EXISTS(SELECT 1 FROM site_content WHERE parent_id=NEW.id AND kind='menu') OR NOT EXISTS(SELECT 1 FROM site_content p WHERE p.id=NEW.parent_id AND p.kind='menu' AND p.parent_id IS NULL)) THEN RAISE(ABORT,'menu_parent_invalid') END;
END;
-- A survey reward is append-only accounting, never a direct balance adjustment.
ALTER TABLE polls ADD COLUMN reward_points INTEGER NOT NULL DEFAULT 0 CHECK(typeof(reward_points)='integer' AND reward_points BETWEEN 0 AND 1000);
CREATE TRIGGER poll_reward_immutable BEFORE UPDATE OF reward_points ON polls WHEN NEW.reward_points<>OLD.reward_points BEGIN SELECT RAISE(ABORT,'poll_reward_immutable'); END;
CREATE TRIGGER poll_reward AFTER INSERT ON poll_votes WHEN (SELECT value FROM settings WHERE key='points_enabled')='1' BEGIN
 INSERT INTO point_ledger(user_id,event_key,kind,delta,reason,balance_after)
 SELECT u.id,'poll:'||p.id||':'||u.id,'adjustment',p.reward_points,'설문 참여 #'||p.id,u.point_balance+p.reward_points
 FROM users u JOIN polls p ON p.id=NEW.poll_id WHERE u.id=NEW.user_id AND u.active=1 AND u.role='member' AND p.reward_points>0;
END;
-- One-level post replies, opt-in and limited to currently public/free threads.
ALTER TABLE boards ADD COLUMN reply_enabled INTEGER NOT NULL DEFAULT 0 CHECK(reply_enabled IN (0,1));
ALTER TABLE posts ADD COLUMN parent_post_id INTEGER REFERENCES posts(id);
CREATE INDEX posts_reply_idx ON posts(board_id,parent_post_id,id DESC) WHERE parent_post_id IS NOT NULL AND deleted=0 AND secret=0;
CREATE TRIGGER post_reply_guard BEFORE INSERT ON posts WHEN NEW.parent_post_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.parent_post_id=NEW.id OR NEW.secret<>0 OR NEW.pinned<>0 OR NEW.deleted<>0 OR NEW.copied_from IS NOT NULL OR NOT EXISTS(
 SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN users u ON u.id=NEW.author_id
 WHERE p.id=NEW.parent_post_id AND p.board_id=NEW.board_id AND p.parent_post_id IS NULL AND p.deleted=0 AND p.secret=0
 AND b.enabled=1 AND b.reply_enabled=1 AND b.secret_mode<>2 AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')='0')
 AND u.active=1 AND (u.role='admin' OR (u.level>=b.list_level AND u.level>=b.read_level AND u.level>=b.write_level))
 ) THEN RAISE(ABORT,'post_reply_denied') END;
END;
CREATE TRIGGER post_reply_identity BEFORE UPDATE OF parent_post_id ON posts WHEN NEW.parent_post_id IS NOT OLD.parent_post_id BEGIN SELECT RAISE(ABORT,'post_reply_immutable'); END;
