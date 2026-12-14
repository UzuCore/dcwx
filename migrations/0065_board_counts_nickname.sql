-- The registration date is the fallback for accounts without a recorded
-- nickname change. Record subsequent actual changes, including admin edits.
ALTER TABLE users ADD COLUMN nickname_changed_at INTEGER NOT NULL DEFAULT 0 CHECK(nickname_changed_at>=0);
INSERT INTO settings(key,value) VALUES('nickname_change_days','30') ON CONFLICT(key) DO NOTHING;
CREATE TRIGGER user_nickname_timestamp AFTER UPDATE OF display_name ON users
WHEN OLD.display_name<>NEW.display_name
BEGIN
 UPDATE users SET nickname_changed_at=unixepoch() WHERE id=NEW.id;
END;

-- O(1) visible board totals: scope -2 is admin, 0 public, positive IDs
-- count only their own secret posts. No per-request scan of board history.
CREATE TABLE board_post_totals(
 board_id INTEGER NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
 scope_id INTEGER NOT NULL,
 total INTEGER NOT NULL CHECK(total>=0),
 PRIMARY KEY(board_id,scope_id)
) WITHOUT ROWID;
INSERT INTO board_post_totals SELECT board_id,-2,COUNT(*) FROM posts WHERE deleted=0 GROUP BY board_id;
INSERT INTO board_post_totals SELECT board_id,CASE WHEN secret=0 THEN 0 ELSE author_id END,COUNT(*) FROM posts WHERE deleted=0 GROUP BY board_id,CASE WHEN secret=0 THEN 0 ELSE author_id END;
CREATE TRIGGER board_total_insert AFTER INSERT ON posts WHEN NEW.deleted=0 BEGIN
 INSERT INTO board_post_totals VALUES(NEW.board_id,-2,1) ON CONFLICT(board_id,scope_id) DO UPDATE SET total=total+1;
 INSERT INTO board_post_totals VALUES(NEW.board_id,CASE WHEN NEW.secret=0 THEN 0 ELSE NEW.author_id END,1) ON CONFLICT(board_id,scope_id) DO UPDATE SET total=total+1;
END;
CREATE TRIGGER board_total_delete AFTER DELETE ON posts WHEN OLD.deleted=0 BEGIN
 UPDATE board_post_totals SET total=total-1 WHERE board_id=OLD.board_id AND scope_id IN(-2,CASE WHEN OLD.secret=0 THEN 0 ELSE OLD.author_id END);
 DELETE FROM board_post_totals WHERE board_id=OLD.board_id AND scope_id=CASE WHEN OLD.secret=0 THEN 0 ELSE OLD.author_id END AND total=0;
END;
CREATE TRIGGER board_total_update AFTER UPDATE OF board_id,deleted,secret,author_id ON posts
WHEN OLD.deleted<>NEW.deleted OR (NEW.deleted=0 AND (OLD.board_id<>NEW.board_id OR OLD.secret<>NEW.secret OR (NEW.secret=1 AND OLD.author_id<>NEW.author_id)))
BEGIN
 UPDATE board_post_totals SET total=total-1 WHERE OLD.deleted=0 AND board_id=OLD.board_id AND scope_id IN(-2,CASE WHEN OLD.secret=0 THEN 0 ELSE OLD.author_id END);
 DELETE FROM board_post_totals WHERE OLD.deleted=0 AND board_id=OLD.board_id AND scope_id=CASE WHEN OLD.secret=0 THEN 0 ELSE OLD.author_id END AND total=0;
 INSERT INTO board_post_totals SELECT NEW.board_id,-2,1 WHERE NEW.deleted=0 ON CONFLICT(board_id,scope_id) DO UPDATE SET total=total+1;
 INSERT INTO board_post_totals SELECT NEW.board_id,CASE WHEN NEW.secret=0 THEN 0 ELSE NEW.author_id END,1 WHERE NEW.deleted=0 ON CONFLICT(board_id,scope_id) DO UPDATE SET total=total+1;
END;
