-- Disposable local browser fixture; never apply to production.
INSERT INTO users(username,email,display_name,password_hash,role,level) VALUES('qa_bulk_author','qa_bulk_author@example.invalid','QA author','fixture','member',2);
INSERT INTO boards(slug,group_id,name,enabled,skin,page_size,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes)
SELECT 'qa-bulk-full',group_id,'QA Full Source',1,'list',50,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes FROM boards WHERE slug='free';
INSERT INTO boards(slug,group_id,name,enabled,skin,page_size,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes)
SELECT 'qa-bulk-destination',group_id,'QA Full Destination',1,'gallery',50,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes FROM boards WHERE slug='free';
WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<55)
INSERT INTO posts(board_id,author_id,title,body,pinned)
SELECT (SELECT id FROM boards WHERE slug='qa-bulk-full'),CASE WHEN i=53 THEN (SELECT id FROM users WHERE username='qa_bulk_author') ELSE (SELECT id FROM users WHERE role='admin' AND active=1 LIMIT 1) END,'QA Full Page '||i,'Local test',CASE WHEN i<=3 THEN 1 ELSE 0 END FROM n;
-- Ensure the 50-post browser preview exercises the materialized destination path.
WITH RECURSIVE n(i) AS(SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10)
INSERT INTO boards(slug,group_id,name,enabled,skin,page_size,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes)
SELECT 'qa-bulk-extra-'||i,group_id,'QA Extra '||i,1,'list',50,list_level,read_level,write_level,comment_level,download_level,secret_mode,upload_count,upload_bytes FROM n CROSS JOIN boards WHERE slug='free';
