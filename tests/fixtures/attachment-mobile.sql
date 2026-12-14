-- Disposable loopback test data only. Do not run against production.
INSERT INTO posts(board_id,author_id,title,body,body_html)
SELECT id,(SELECT id FROM users WHERE role='admin' LIMIT 1),'QA mobile attachments','QA typography table',
'<p><strong>QA typography</strong></p><table><tbody><tr><th colspan="2">Table title</th></tr><tr><td>First</td><td>Second</td></tr></tbody></table>'
FROM boards WHERE slug='free';
INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state,description)
SELECT p.id,p.author_id,'qa-mobile-attachment-1','긴파일명_한국어_영어_0123456789_abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz_최종패치파일.zip',12345678,'active','QA saved description'
FROM posts p WHERE title='QA mobile attachments';
INSERT INTO attachments(post_id,uploader_id,object_key,name,bytes,state,description)
SELECT p.id,p.author_id,'qa-mobile-attachment-2','short.txt',12,'active','QA saved description'
FROM posts p WHERE title='QA mobile attachments';
