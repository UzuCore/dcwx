-- Return an already relocated private historical thread to its original
-- released board without discarding either receipt. This narrowly allows
-- the owner's original download policy; secret visibility never changes.
CREATE TABLE legacy_live_post_returns(
 post_id INTEGER PRIMARY KEY REFERENCES legacy_live_post_moves(post_id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 previous_revision INTEGER NOT NULL CHECK(previous_revision>=0),
 created_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER legacy_live_post_return_guard BEFORE INSERT ON legacy_live_post_returns
 WHEN NOT EXISTS(
  SELECT 1 FROM legacy_live_post_moves m
  JOIN posts p ON p.id=m.post_id AND p.board_id=m.target_board_id
  JOIN boards src ON src.id=m.target_board_id AND src.enabled=1
  JOIN boards dst ON dst.id=m.source_board_id AND dst.enabled=1
  JOIN legacy_live_releases lr ON lr.source=m.source
  JOIN legacy_import_batches x ON x.source=m.source AND x.complete_archive=1 AND x.group_id=dst.group_id
  JOIN legacy_service_board_policies bp ON bp.source=m.source AND bp.board_id=dst.id
  JOIN legacy_complete_records pr ON pr.source=m.source AND pr.kind='post' AND pr.target_id=p.id AND pr.post_id=p.id
  JOIN board_groups sg ON sg.id=src.group_id AND sg.members_only=0
  JOIN board_groups dg ON dg.id=dst.group_id AND dg.members_only=0
  JOIN users actor ON actor.id=NEW.actor_id AND actor.role='admin' AND actor.active=1 AND actor.withdrawn_at IS NULL
  WHERE m.post_id=NEW.post_id AND p.deleted=0 AND p.pinned=0 AND p.secret=1 AND p.bulk_revision=NEW.previous_revision
 )
 BEGIN SELECT RAISE(ABORT,'legacy_post_return_denied'); END;
CREATE TRIGGER legacy_live_post_return_immutable BEFORE UPDATE ON legacy_live_post_returns
 BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_live_post_return_hold BEFORE DELETE ON legacy_live_post_returns
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER post_move_guard;
CREATE TRIGGER post_move_guard BEFORE UPDATE OF board_id ON posts WHEN OLD.board_id<>NEW.board_id BEGIN
 SELECT CASE WHEN OLD.deleted=1 OR NOT EXISTS(
 SELECT 1 FROM boards src JOIN boards dst ON dst.id=NEW.board_id
 WHERE src.id=OLD.board_id AND dst.list_level>=src.list_level AND dst.read_level>=src.read_level
 AND (dst.download_level>=src.download_level OR (OLD.secret=1 AND NEW.secret=1 AND OLD.author_id=NEW.author_id AND EXISTS(SELECT 1 FROM legacy_live_post_returns r JOIN legacy_live_post_moves m ON m.post_id=r.post_id WHERE r.post_id=OLD.id AND r.previous_revision=OLD.bulk_revision AND m.target_board_id=OLD.board_id AND m.source_board_id=NEW.board_id))) AND (src.enabled=1 OR dst.enabled=0)
 AND (dst.secret_mode=1 OR (dst.secret_mode=0 AND OLD.secret=0) OR (dst.secret_mode=2 AND OLD.secret=1))
 ) THEN RAISE(ABORT,'post_move_policy') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM attachments WHERE post_id=OLD.id AND state='pending') THEN RAISE(ABORT,'post_move_pending') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM attachments a JOIN boards b ON b.id=NEW.board_id WHERE a.post_id=OLD.id AND a.state='active' AND a.bytes>b.upload_bytes)
 OR (SELECT COUNT(*) FROM attachments WHERE post_id=OLD.id AND state='active')>(SELECT upload_count FROM boards WHERE id=NEW.board_id)
 THEN RAISE(ABORT,'post_move_files') END;
END;
DROP TRIGGER legacy_review_service_post_move_hold;
CREATE TRIGGER legacy_review_service_post_move_hold BEFORE UPDATE OF board_id ON posts
 WHEN NEW.board_id<>OLD.board_id AND EXISTS(
  SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id
  JOIN legacy_review_service_stages s ON s.source=x.source
  WHERE (b.id=OLD.board_id OR b.id=NEW.board_id)
   AND (NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source)
    OR (EXISTS(SELECT 1 FROM legacy_import_items i WHERE i.source=x.source AND i.kind='post' AND i.target_id=OLD.id)
     AND NOT EXISTS(SELECT 1 FROM legacy_live_post_moves m LEFT JOIN legacy_live_post_returns r ON r.post_id=m.post_id
      WHERE m.source=x.source AND m.post_id=OLD.id AND (
       (r.post_id IS NULL AND m.source_board_id=OLD.board_id AND m.target_board_id=NEW.board_id)
       OR (r.previous_revision=OLD.bulk_revision AND OLD.secret=1 AND NEW.secret=1 AND OLD.author_id=NEW.author_id AND m.target_board_id=OLD.board_id AND m.source_board_id=NEW.board_id)
      ))))
 )
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_live_post_return_apply AFTER INSERT ON legacy_live_post_returns BEGIN
 UPDATE posts SET board_id=(SELECT source_board_id FROM legacy_live_post_moves WHERE post_id=NEW.post_id)
 WHERE id=NEW.post_id AND board_id=(SELECT target_board_id FROM legacy_live_post_moves WHERE post_id=NEW.post_id)
 AND deleted=0 AND pinned=0 AND secret=1 AND bulk_revision=NEW.previous_revision;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM posts p JOIN legacy_live_post_moves m ON m.post_id=p.id WHERE p.id=NEW.post_id AND p.board_id=m.source_board_id AND p.secret=1 AND p.bulk_revision=NEW.previous_revision+1)
 THEN RAISE(ABORT,'legacy_post_return_denied') END;
 INSERT INTO audit_log(actor_id,action,target) SELECT NEW.actor_id,'legacy.post.return',m.post_id||':'||m.target_board_id||'->'||m.source_board_id FROM legacy_live_post_moves m WHERE m.post_id=NEW.post_id;
END;
