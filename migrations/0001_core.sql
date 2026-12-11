PRAGMA foreign_keys=ON;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO settings VALUES ('site_name','CloudBoard'),('site_description','한국형 커뮤니티'),('registration','1');
CREATE TABLE users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 display_name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin')),
 level INTEGER NOT NULL DEFAULT 2 CHECK(level BETWEEN 1 AND 10), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, window INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX rate_limits_window_idx ON rate_limits(window);
CREATE TABLE board_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE boards (
 id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, group_id INTEGER NOT NULL REFERENCES board_groups(id), name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', skin TEXT NOT NULL DEFAULT 'list' CHECK(skin IN ('list','gallery','downloads','qna')),
 categories TEXT NOT NULL DEFAULT '', page_size INTEGER NOT NULL DEFAULT 20 CHECK(page_size BETWEEN 10 AND 50),
 list_level INTEGER NOT NULL DEFAULT 0 CHECK(list_level BETWEEN 0 AND 10),
 read_level INTEGER NOT NULL DEFAULT 0 CHECK(read_level BETWEEN 0 AND 10),
 write_level INTEGER NOT NULL DEFAULT 2 CHECK(write_level BETWEEN 1 AND 10),
 comment_level INTEGER NOT NULL DEFAULT 2 CHECK(comment_level BETWEEN 1 AND 10),
 download_level INTEGER NOT NULL DEFAULT 2 CHECK(download_level BETWEEN 0 AND 10),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX boards_group_idx ON boards(group_id,sort_order,id);
CREATE TABLE posts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL REFERENCES boards(id), author_id INTEGER NOT NULL REFERENCES users(id),
 title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)),
 deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)), created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX posts_board_idx ON posts(board_id,deleted,pinned DESC,id DESC);
CREATE INDEX posts_author_idx ON posts(author_id,id);
CREATE TABLE comments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER NOT NULL REFERENCES posts(id), author_id INTEGER NOT NULL REFERENCES users(id),
 body TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)), created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX comments_post_idx ON comments(post_id,deleted,id);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL REFERENCES users(id), action TEXT NOT NULL, target TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch()));
INSERT INTO board_groups(name,sort_order) VALUES ('커뮤니티',0);
INSERT INTO boards(slug,group_id,name,description,write_level,comment_level) VALUES ('notice',1,'공지사항','사이트 공지',10,2),('free',1,'자유게시판','자유롭게 이야기하는 공간',2,2);
