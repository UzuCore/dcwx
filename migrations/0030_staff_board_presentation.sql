-- Narrow, explicit public board display delegation. No changes to existing grants or board policy.
ALTER TABLE boards ADD COLUMN presentation_revision INTEGER NOT NULL DEFAULT 0 CHECK(presentation_revision>=0);
CREATE TABLE staff_board_presentation_grants (
 user_id INTEGER NOT NULL REFERENCES users(id),
 board_id INTEGER NOT NULL REFERENCES boards(id),
 permission TEXT NOT NULL CHECK(permission IN('read','write')),
 PRIMARY KEY(user_id,board_id,permission)
) WITHOUT ROWID;
CREATE INDEX staff_board_presentation_target_idx ON staff_board_presentation_grants(board_id,user_id,permission);
CREATE TRIGGER staff_board_presentation_guard BEFORE INSERT ON staff_board_presentation_grants BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id AND active=1 AND role='member' AND withdrawn_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM boards b JOIN board_groups g ON g.id=b.group_id WHERE b.id=NEW.board_id AND b.enabled=1 AND b.list_level=0 AND b.read_level=0 AND b.read_cost=0 AND b.download_cost=0 AND b.secret_mode<>2 AND g.members_only=0)
 OR (SELECT COUNT(*) FROM staff_board_presentation_grants)>=500 THEN RAISE(ABORT,'board_presentation_grant_invalid') END;
END;
CREATE TRIGGER staff_board_presentation_immutable BEFORE UPDATE ON staff_board_presentation_grants BEGIN SELECT RAISE(ABORT,'board_presentation_grant_immutable'); END;
CREATE TRIGGER staff_board_presentation_user_revoke AFTER UPDATE OF active,role,withdrawn_at ON users
 WHEN NEW.active<>1 OR NEW.role<>'member' OR NEW.withdrawn_at IS NOT NULL BEGIN DELETE FROM staff_board_presentation_grants WHERE user_id=NEW.id; END;
CREATE TRIGGER staff_board_presentation_board_revoke AFTER UPDATE OF group_id,enabled,list_level,read_level,read_cost,download_cost,secret_mode ON boards
 WHEN NEW.enabled<>1 OR NEW.list_level<>0 OR NEW.read_level<>0 OR NEW.read_cost<>0 OR NEW.download_cost<>0 OR NEW.secret_mode=2 OR NEW.group_id<>OLD.group_id
 BEGIN DELETE FROM staff_board_presentation_grants WHERE board_id=NEW.id; END;
CREATE TRIGGER staff_board_presentation_group_revoke AFTER UPDATE OF members_only ON board_groups
 WHEN NEW.members_only<>0 BEGIN DELETE FROM staff_board_presentation_grants WHERE board_id IN(SELECT id FROM boards WHERE group_id=NEW.id); END;
CREATE TRIGGER staff_board_presentation_board_delete BEFORE DELETE ON boards BEGIN DELETE FROM staff_board_presentation_grants WHERE board_id=OLD.id; END;
-- Advance on actual presentation/policy changes, including administrator edits.
CREATE TRIGGER board_presentation_revision AFTER UPDATE OF description,page_size,name,slug,group_id,enabled,list_level,read_level,read_cost,download_cost,secret_mode ON boards
 WHEN NEW.description IS NOT OLD.description OR NEW.page_size<>OLD.page_size OR NEW.name<>OLD.name OR NEW.slug<>OLD.slug OR NEW.group_id<>OLD.group_id OR NEW.enabled<>OLD.enabled OR NEW.list_level<>OLD.list_level OR NEW.read_level<>OLD.read_level OR NEW.read_cost<>OLD.read_cost OR NEW.download_cost<>OLD.download_cost OR NEW.secret_mode<>OLD.secret_mode
 BEGIN UPDATE boards SET presentation_revision=OLD.presentation_revision+1 WHERE id=OLD.id; END;
