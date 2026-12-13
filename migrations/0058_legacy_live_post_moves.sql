-- Preserve original board provenance when the operator moves released
-- historical threads. No change to unreleased archives or ordinary access.
CREATE TABLE legacy_live_post_moves(
 post_id INTEGER PRIMARY KEY REFERENCES posts(id),
 source TEXT NOT NULL REFERENCES legacy_live_releases(source),
 source_board_id INTEGER NOT NULL REFERENCES boards(id),
 target_board_id INTEGER NOT NULL REFERENCES boards(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(source_board_id<>target_board_id)
);
CREATE TRIGGER legacy_live_post_move_receipt_guard BEFORE INSERT ON legacy_live_post_moves
 WHEN NOT EXISTS(
  SELECT 1 FROM posts p
  JOIN legacy_complete_records pr ON pr.kind='post' AND pr.target_id=p.id AND pr.post_id=p.id AND pr.source=NEW.source
  JOIN legacy_live_releases lr ON lr.source=pr.source
  JOIN legacy_import_batches bx ON bx.source=pr.source AND bx.complete_archive=1
  JOIN boards src ON src.id=p.board_id AND src.group_id=bx.group_id
  JOIN legacy_service_board_policies bp ON bp.source=pr.source AND bp.board_id=src.id
  JOIN boards dst ON dst.id=NEW.target_board_id
  JOIN board_groups sg ON sg.id=src.group_id AND sg.members_only=0
  JOIN board_groups dg ON dg.id=dst.group_id AND dg.members_only=0
  JOIN users actor ON actor.id=NEW.actor_id AND actor.role='admin' AND actor.active=1 AND actor.withdrawn_at IS NULL
  WHERE p.id=NEW.post_id AND p.board_id=NEW.source_board_id AND p.deleted=0 AND p.pinned=0
   AND src.enabled=1 AND dst.enabled=1
   AND NOT EXISTS(SELECT 1 FROM legacy_import_batches other WHERE other.group_id=dst.group_id)
 )
 BEGIN SELECT RAISE(ABORT,'legacy_post_relocation_denied'); END;
CREATE TRIGGER legacy_live_post_move_receipt_immutable BEFORE UPDATE ON legacy_live_post_moves
 BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_live_post_move_receipt_hold BEFORE DELETE ON legacy_live_post_moves
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER legacy_review_service_post_move_hold;
CREATE TRIGGER legacy_review_service_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND EXISTS(
  SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id
  JOIN legacy_review_service_stages s ON s.source=x.source
  WHERE (b.id=OLD.board_id OR b.id=NEW.board_id)
   AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source)
    OR (EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)
     AND NOT EXISTS(SELECT 1 FROM legacy_live_post_moves m
      WHERE m.source=x.source AND m.post_id=OLD.id AND m.source_board_id=OLD.board_id AND m.target_board_id=NEW.board_id)))
 )
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
-- The ordinary move, file limits, point and group guards still execute.
-- The move and receipt cannot commit separately.
CREATE TRIGGER legacy_live_post_move_apply AFTER INSERT ON legacy_live_post_moves BEGIN
 UPDATE posts SET board_id=NEW.target_board_id WHERE id=NEW.post_id AND board_id=NEW.source_board_id AND deleted=0 AND pinned=0;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM posts WHERE id=NEW.post_id AND board_id=NEW.target_board_id) THEN RAISE(ABORT,'legacy_post_relocation_denied') END;
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.actor_id,'legacy.post.move',NEW.post_id||':'||NEW.source_board_id||'->'||NEW.target_board_id);
END;
