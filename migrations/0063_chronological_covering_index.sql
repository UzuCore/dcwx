-- Keep the existing index name, ordered prefix and partial predicate.
-- Include only the fields needed to skip visible chronological candidates.
-- The number of indexes maintained for each post does not increase.
DROP INDEX posts_board_chrono_idx;
CREATE INDEX posts_board_chrono_idx ON posts(board_id,pinned DESC,created_at DESC,id DESC,secret,author_id,category) WHERE deleted=0;
