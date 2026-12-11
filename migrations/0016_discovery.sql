-- Read-only discovery indexes. Existing rows and configuration are preserved.
CREATE INDEX posts_public_notice_idx ON posts(id DESC) WHERE deleted=0 AND pinned=1 AND secret=0;
CREATE INDEX posts_board_recent_idx ON posts(board_id,id DESC) WHERE deleted=0;
