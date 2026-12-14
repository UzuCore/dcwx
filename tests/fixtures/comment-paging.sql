-- Local-only fixture; no production writes.
INSERT INTO posts(board_id,author_id,title,body)
SELECT id,(SELECT id FROM users WHERE role='admin' LIMIT 1),'QA comment paging','Pagination test' FROM boards WHERE slug='free';
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<215)
INSERT INTO comments(post_id,author_id,body,secret)
SELECT p.id,p.author_id,'QA paging comment '||i,CASE WHEN i%10=0 THEN 1 ELSE 0 END
FROM posts p CROSS JOIN n WHERE p.title='QA comment paging';
