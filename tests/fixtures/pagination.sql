WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<25)
INSERT INTO posts(board_id,author_id,title,body,category,pinned)
SELECT (SELECT id FROM boards WHERE slug='free'),1,printf('pagination-%02d',n),'pagination fixture','QA',CASE WHEN n<=3 THEN 1 ELSE 0 END FROM numbers;
