-- Local visual QA only. Apply after pagination.sql and pagination checks.
-- Synthetic counter values exercise the display, not reaction persistence.
UPDATE posts SET title='오늘의 커뮤니티 이용 안내',good_count=0,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-01';
UPDATE posts SET title='자유게시판 공지사항',good_count=1,comment_count=1 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-02';
UPDATE posts SET title='게임 패치 관련 안내',good_count=8,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-03';
UPDATE posts SET title='오늘은 어떤 게임을 하고 계시나요?',good_count=12,comment_count=26 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-04';
UPDATE posts SET title='오랜만에 게임을 다시 플레이해 봤습니다',good_count=0,comment_count=4 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-05';
UPDATE posts SET title='주말에 갈 만한 곳 추천해 주세요',good_count=6,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-06';
UPDATE posts SET title='최근 재미있게 본 작품',good_count=1234,comment_count=18 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-07';
UPDATE posts SET title='자유롭게 이야기해요',good_count=2,comment_count=2 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-08';
UPDATE posts SET title='오늘의 커뮤니티 이용 안내',good_count=0,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-09';
UPDATE posts SET title='자유게시판 공지사항',good_count=1,comment_count=1 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-10';
UPDATE posts SET title='게임 패치 관련 안내',good_count=8,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-11';
UPDATE posts SET title='오늘은 어떤 게임을 하고 계시나요?',good_count=12,comment_count=26 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-12';
UPDATE posts SET title='오랜만에 게임을 다시 플레이해 봤습니다',good_count=0,comment_count=4 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-13';
UPDATE posts SET title='주말에 갈 만한 곳 추천해 주세요',good_count=6,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-14';
UPDATE posts SET title='최근 재미있게 본 작품',good_count=1234,comment_count=18 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-15';
UPDATE posts SET title='자유롭게 이야기해요',good_count=2,comment_count=2 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-16';
UPDATE posts SET title='오늘의 커뮤니티 이용 안내',good_count=0,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-17';
UPDATE posts SET title='자유게시판 공지사항',good_count=1,comment_count=1 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-18';
UPDATE posts SET title='게임 패치 관련 안내',good_count=8,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-19';
UPDATE posts SET title='오늘은 어떤 게임을 하고 계시나요?',good_count=12,comment_count=26 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-20';
UPDATE posts SET title='오랜만에 게임을 다시 플레이해 봤습니다',good_count=0,comment_count=4 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-21';
UPDATE posts SET title='주말에 갈 만한 곳 추천해 주세요',good_count=6,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-22';
UPDATE posts SET title='최근 재미있게 본 작품',good_count=1234,comment_count=18 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-23';
UPDATE posts SET title='자유롭게 이야기해요',good_count=2,comment_count=2 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-24';
UPDATE posts SET title='오늘의 커뮤니티 이용 안내',good_count=0,comment_count=0 WHERE board_id=(SELECT id FROM boards WHERE slug='free') AND title='pagination-25';
