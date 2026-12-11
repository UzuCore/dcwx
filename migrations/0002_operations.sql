ALTER TABLE rate_limits ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;
UPDATE rate_limits SET expires_at=0;
CREATE INDEX rate_limits_expiry_idx ON rate_limits(expires_at);
ALTER TABLE posts ADD COLUMN comment_count INTEGER NOT NULL DEFAULT 0 CHECK(comment_count>=0);
UPDATE posts SET comment_count=(SELECT COUNT(*) FROM comments WHERE comments.post_id=posts.id AND comments.deleted=0);
CREATE TRIGGER comment_count_insert AFTER INSERT ON comments WHEN NEW.deleted=0 BEGIN
 UPDATE posts SET comment_count=comment_count+1 WHERE id=NEW.post_id;
END;
CREATE TRIGGER comment_count_state AFTER UPDATE OF deleted ON comments WHEN OLD.deleted<>NEW.deleted BEGIN
 UPDATE posts SET comment_count=comment_count+OLD.deleted-NEW.deleted WHERE id=NEW.post_id;
END;
CREATE TRIGGER comment_count_delete AFTER DELETE ON comments WHEN OLD.deleted=0 BEGIN
 UPDATE posts SET comment_count=comment_count-1 WHERE id=OLD.post_id;
END;
CREATE INDEX posts_board_category_idx ON posts(board_id,deleted,category,pinned DESC,id DESC);
CREATE INDEX boards_nav_idx ON boards(enabled,sort_order,id);
