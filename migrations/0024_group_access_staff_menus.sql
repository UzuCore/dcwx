-- Opt-in member allowlists. All existing groups start open.
ALTER TABLE board_groups ADD COLUMN members_only INTEGER NOT NULL DEFAULT 0 CHECK(members_only IN(0,1));
CREATE TABLE group_members (
 group_id INTEGER NOT NULL REFERENCES board_groups(id),
 user_id INTEGER NOT NULL REFERENCES users(id),
 PRIMARY KEY(group_id,user_id)
) WITHOUT ROWID;
CREATE INDEX group_members_user_idx ON group_members(user_id,group_id);
CREATE TRIGGER group_member_guard BEFORE INSERT ON group_members BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member')
 OR (SELECT COUNT(*) FROM group_members WHERE group_id=NEW.group_id)>=500
 OR (SELECT COUNT(*) FROM group_members)>=10000 THEN RAISE(ABORT,'group_member_invalid') END;
END;
CREATE TRIGGER group_member_immutable BEFORE UPDATE ON group_members BEGIN SELECT RAISE(ABORT,'group_member_immutable'); END;
CREATE TRIGGER group_member_revoke AFTER UPDATE OF active,role ON users WHEN NEW.active<>1 OR NEW.role<>'member' BEGIN DELETE FROM group_members WHERE user_id=NEW.id; END;
CREATE TRIGGER group_thumbnail_guard BEFORE INSERT ON attachment_thumbnails WHEN EXISTS(SELECT 1 FROM attachments a JOIN posts p ON p.id=a.post_id JOIN boards b ON b.id=p.board_id JOIN board_groups g ON g.id=b.group_id WHERE a.id=NEW.attachment_id AND g.members_only=1) BEGIN SELECT RAISE(ABORT,'thumbnail_denied'); END;
CREATE TRIGGER group_post_insert BEFORE INSERT ON posts WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=NEW.board_id AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'post_forbidden'); END;
CREATE TRIGGER group_comment_insert BEFORE INSERT ON comments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.author_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'comment_forbidden'); END;
CREATE TRIGGER group_reaction_insert BEFORE INSERT ON post_reactions WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.user_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'reaction_forbidden'); END;
CREATE TRIGGER group_scrap_insert BEFORE INSERT ON scraps WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.user_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'scrap_forbidden'); END;
CREATE TRIGGER group_attachment_insert BEFORE INSERT ON attachments WHEN EXISTS(SELECT 1 FROM boards b WHERE b.id=(SELECT board_id FROM posts WHERE id=NEW.post_id) AND EXISTS(SELECT 1 FROM board_groups g WHERE g.id=b.group_id AND g.members_only=1) AND NOT EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.uploader_id AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=b.group_id AND gm.user_id=u.id)))) BEGIN SELECT RAISE(ABORT,'attachment_post_unavailable'); END;
-- Do not move or copy content across a restricted group boundary (including board relocation).
CREATE TRIGGER group_post_move BEFORE UPDATE OF board_id ON posts WHEN NEW.board_id<>OLD.board_id AND EXISTS(
 SELECT 1 FROM boards src JOIN boards dst ON dst.id=NEW.board_id JOIN board_groups s ON s.id=src.group_id JOIN board_groups d ON d.id=dst.group_id
 WHERE src.id=OLD.board_id AND src.group_id<>dst.group_id AND (s.members_only=1 OR d.members_only=1)
) BEGIN SELECT RAISE(ABORT,'post_move_policy'); END;
CREATE TRIGGER group_post_copy BEFORE INSERT ON posts WHEN NEW.copied_from IS NOT NULL AND EXISTS(
 SELECT 1 FROM posts p JOIN boards src ON src.id=p.board_id JOIN boards dst ON dst.id=NEW.board_id JOIN board_groups s ON s.id=src.group_id JOIN board_groups d ON d.id=dst.group_id
 WHERE p.id=NEW.copied_from AND src.group_id<>dst.group_id AND (s.members_only=1 OR d.members_only=1)
) BEGIN SELECT RAISE(ABORT,'post_copy_policy'); END;
CREATE TRIGGER group_board_move BEFORE UPDATE OF group_id ON boards WHEN NEW.group_id<>OLD.group_id AND EXISTS(
 SELECT 1 FROM board_groups s JOIN board_groups d ON d.id=NEW.group_id WHERE s.id=OLD.group_id AND (s.members_only=1 OR d.members_only=1)
) BEGIN SELECT RAISE(ABORT,'group_board_move_denied'); END;
-- Explicit per-menu read-only delegation. No administrator role or existing admin-route access is granted.
CREATE TABLE staff_menu_grants (
 user_id INTEGER NOT NULL REFERENCES users(id),
 menu TEXT NOT NULL CHECK(menu IN('storage','stats','polls','content')),
 PRIMARY KEY(user_id,menu)
) WITHOUT ROWID;
CREATE TRIGGER staff_menu_guard BEFORE INSERT ON staff_menu_grants BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member')
 OR (SELECT COUNT(*) FROM staff_menu_grants)>=500 THEN RAISE(ABORT,'staff_menu_invalid') END;
END;
CREATE TRIGGER staff_menu_immutable BEFORE UPDATE ON staff_menu_grants BEGIN SELECT RAISE(ABORT,'staff_menu_immutable'); END;
CREATE TRIGGER staff_menu_revoke AFTER UPDATE OF active,role ON users WHEN NEW.active<>1 OR NEW.role<>'member' BEGIN DELETE FROM staff_menu_grants WHERE user_id=NEW.id; END;
