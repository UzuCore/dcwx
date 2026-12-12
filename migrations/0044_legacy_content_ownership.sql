-- Released service content is editable; original evidence remains immutable.
-- A verified, explicitly approved identity match transfers content ownership
-- only, never the historical account, password, role, level, or points.
CREATE TABLE legacy_content_claims (
 source TEXT NOT NULL,
 source_id TEXT NOT NULL,
 user_id INTEGER NOT NULL REFERENCES users(id),
 actor_id INTEGER NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(source,source_id),
 UNIQUE(source,user_id),
 FOREIGN KEY(source,source_id) REFERENCES legacy_archived_members(source,source_id)
) WITHOUT ROWID;
CREATE TRIGGER legacy_content_claim_guard BEFORE INSERT ON legacy_content_claims
 WHEN NOT EXISTS(SELECT 1 FROM legacy_archived_members m JOIN legacy_live_releases lr ON lr.source=m.source
 JOIN users u ON u.id=NEW.user_id JOIN users a ON a.id=NEW.actor_id
 WHERE m.source=NEW.source AND m.source_id=NEW.source_id AND u.active=1 AND u.role='member'
 AND u.email_verified_at IS NOT NULL AND u.withdrawn_at IS NULL AND a.active=1 AND a.role='admin' AND a.withdrawn_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'legacy_content_claim_denied'); END;
CREATE TRIGGER legacy_content_claim_immutable BEFORE UPDATE ON legacy_content_claims BEGIN SELECT RAISE(ABORT,'legacy_review_immutable'); END;
CREATE TRIGGER legacy_content_claim_hold BEFORE DELETE ON legacy_content_claims BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TABLE legacy_service_post_edits (
 post_id INTEGER PRIMARY KEY REFERENCES posts(id),
 body_changed INTEGER NOT NULL CHECK(body_changed IN(0,1)),
 changed_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER legacy_service_post_edit_receipt AFTER UPDATE OF title,body,body_html ON posts
 WHEN (NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body OR NEW.body_html IS NOT OLD.body_html)
 AND EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.target_id=NEW.id)
 BEGIN INSERT INTO legacy_service_post_edits(post_id,body_changed) VALUES(NEW.id,NEW.body IS NOT OLD.body OR NEW.body_html IS NOT OLD.body_html) ON CONFLICT(post_id) DO UPDATE SET changed_at=unixepoch(),body_changed=max(body_changed,excluded.body_changed); END;
CREATE TABLE legacy_service_comment_edits (
 comment_id INTEGER PRIMARY KEY REFERENCES comments(id),
 changed_at INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TRIGGER legacy_service_comment_edit_receipt AFTER UPDATE OF body ON comments
 WHEN NEW.body IS NOT OLD.body
 AND EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='comment' AND r.target_id=NEW.id)
 BEGIN INSERT INTO legacy_service_comment_edits(comment_id) VALUES(NEW.id) ON CONFLICT(comment_id) DO UPDATE SET changed_at=unixepoch(); END;

DROP TRIGGER legacy_review_service_post_edit_hold;
CREATE TRIGGER legacy_review_service_post_edit_hold BEFORE UPDATE OF author_id,title,body,body_html,secret,pinned,deleted,created_at,updated_at ON posts
 WHEN EXISTS(SELECT 1 FROM boards b JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE b.id=OLD.board_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 AND NOT (NEW.author_id=OLD.author_id AND NEW.title=OLD.title AND NEW.secret=OLD.secret AND NEW.pinned=OLD.pinned AND NEW.deleted=OLD.deleted AND NEW.created_at=OLD.created_at AND NEW.updated_at=OLD.updated_at AND EXISTS(SELECT 1 FROM legacy_service_image_renderings r WHERE r.post_id=OLD.id AND OLD.body=r.template_body AND OLD.body_html=r.template_html AND NEW.body=r.rendered_body AND NEW.body_html=r.rendered_html))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
CREATE TRIGGER legacy_live_post_identity BEFORE UPDATE OF author_id,created_at,secret ON posts
 WHEN EXISTS(SELECT 1 FROM legacy_complete_records r JOIN legacy_live_releases lr ON lr.source=r.source WHERE r.kind='post' AND r.target_id=OLD.id)
 AND (NEW.created_at IS NOT OLD.created_at OR NEW.secret IS NOT OLD.secret OR (NEW.author_id IS NOT OLD.author_id AND NOT EXISTS(
 SELECT 1 FROM legacy_complete_records r JOIN legacy_archived_members m ON m.source=r.source AND m.source_id=r.source_author
 JOIN legacy_content_claims c ON c.source=m.source AND c.source_id=m.source_id
 WHERE r.kind='post' AND r.target_id=OLD.id AND m.user_id=OLD.author_id AND c.user_id=NEW.author_id)))
 BEGIN SELECT RAISE(ABORT,'legacy_content_identity'); END;
DROP TRIGGER legacy_review_service_comment_edit_hold;
CREATE TRIGGER legacy_review_service_comment_edit_hold BEFORE UPDATE ON comments
 WHEN EXISTS(SELECT 1 FROM posts p JOIN boards b ON b.id=p.board_id JOIN legacy_import_batches x ON x.group_id=b.group_id JOIN legacy_review_service_stages s ON s.source=x.source WHERE p.id=OLD.post_id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=x.source))
 BEGIN SELECT RAISE(ABORT,'legacy_review_private_hold'); END;
DROP TRIGGER comment_parent_immutable;
CREATE TRIGGER comment_parent_immutable BEFORE UPDATE OF parent_id,post_id,author_id ON comments
 WHEN NEW.parent_id IS NOT OLD.parent_id OR NEW.post_id IS NOT OLD.post_id OR (NEW.author_id IS NOT OLD.author_id AND NOT EXISTS(
 SELECT 1 FROM legacy_complete_records r JOIN legacy_archived_members m ON m.source=r.source AND m.source_id=r.source_author
 JOIN legacy_content_claims c ON c.source=m.source AND c.source_id=m.source_id
 WHERE r.kind='comment' AND r.target_id=OLD.id AND m.user_id=OLD.author_id AND c.user_id=NEW.author_id))
 BEGIN SELECT RAISE(ABORT,'comment_identity'); END;
CREATE TRIGGER legacy_live_comment_created_hold BEFORE UPDATE OF created_at ON comments
 WHEN NEW.created_at IS NOT OLD.created_at AND EXISTS(SELECT 1 FROM legacy_complete_records r WHERE r.kind='comment' AND r.target_id=OLD.id)
 BEGIN SELECT RAISE(ABORT,'legacy_content_identity'); END;
CREATE TRIGGER legacy_content_claim_apply AFTER INSERT ON legacy_content_claims BEGIN
 UPDATE posts SET author_id=NEW.user_id WHERE id IN(SELECT target_id FROM legacy_complete_records WHERE source=NEW.source AND source_author=NEW.source_id AND kind='post');
 UPDATE comments SET author_id=NEW.user_id WHERE id IN(SELECT target_id FROM legacy_complete_records WHERE source=NEW.source AND source_author=NEW.source_id AND kind='comment');
 INSERT INTO audit_log(actor_id,action,target) VALUES(NEW.actor_id,'legacy.content.claim',NEW.source||':'||NEW.source_id||':'||NEW.user_id);
END;
-- Trash is service-only for historic files; original R2 bindings remain.
DROP TRIGGER legacy_attachment_post_hold;
CREATE TRIGGER legacy_attachment_post_hold BEFORE UPDATE OF board_id,deleted,secret ON posts
 WHEN (NEW.board_id<>OLD.board_id OR NEW.deleted<>0 OR NEW.secret<>0)
 AND EXISTS(SELECT 1 FROM legacy_attachment_intake a WHERE a.post_id=OLD.id AND NOT EXISTS(SELECT 1 FROM legacy_live_releases WHERE source=a.source))
 BEGIN SELECT RAISE(ABORT,'legacy_attachment_private_hold'); END;
DROP TRIGGER post_trash;
CREATE TRIGGER post_trash AFTER UPDATE OF deleted ON posts WHEN OLD.deleted=0 AND NEW.deleted=1 BEGIN
 UPDATE posts SET trashed_at=unixepoch() WHERE id=NEW.id;
 UPDATE attachments SET purge_after=unixepoch()+604800 WHERE post_id=NEW.id AND state='active'
 AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id);
END;
DROP TRIGGER post_restore;
CREATE TRIGGER post_restore AFTER UPDATE OF deleted ON posts WHEN OLD.deleted=1 AND NEW.deleted=0 BEGIN
 UPDATE posts SET trashed_at=NULL WHERE id=NEW.id;
 UPDATE attachments SET purge_after=NULL WHERE post_id=NEW.id AND state='active' AND purge_after IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM legacy_service_image_bindings l WHERE l.attachment_id=attachments.id);
END;
