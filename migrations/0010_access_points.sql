-- Access fees are opt-in, nonnegative, and charged once per member and post.
ALTER TABLE boards ADD COLUMN read_cost INTEGER NOT NULL DEFAULT 0 CHECK(typeof(read_cost)='integer' AND read_cost BETWEEN 0 AND 1000);
ALTER TABLE boards ADD COLUMN download_cost INTEGER NOT NULL DEFAULT 0 CHECK(typeof(download_cost)='integer' AND download_cost BETWEEN 0 AND 1000);
-- Avoid accidentally weakening an access policy when moving/copying a thread.
CREATE TRIGGER post_move_access_guard BEFORE UPDATE OF board_id ON posts WHEN OLD.board_id<>NEW.board_id BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM boards src JOIN boards dst ON dst.id=NEW.board_id WHERE src.id=OLD.board_id AND (dst.read_cost<src.read_cost OR dst.download_cost<src.download_cost)) THEN RAISE(ABORT,'post_move_policy') END;
END;
CREATE TRIGGER post_copy_access_guard BEFORE INSERT ON posts WHEN NEW.copied_from IS NOT NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM posts p JOIN boards src ON src.id=p.board_id JOIN boards dst ON dst.id=NEW.board_id WHERE p.id=NEW.copied_from AND (dst.read_cost<src.read_cost OR dst.download_cost<src.download_cost)) THEN RAISE(ABORT,'post_copy_policy') END;
END;
