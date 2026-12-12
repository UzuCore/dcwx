-- Released boards retain original creation dates. Avoid sorting the entire
-- non-notice segment on every chronological page; ordinary ID order is kept.
CREATE INDEX posts_board_chrono_idx ON posts(board_id,pinned DESC,created_at DESC,id DESC) WHERE deleted=0;
