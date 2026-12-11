-- Applied only to the isolated E2E database after other regression suites.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<42)
INSERT INTO posts(id,board_id,author_id,title,body)
SELECT 5000+i,2,(SELECT id FROM users WHERE role='admin' LIMIT 1),'QA search '||printf('%03d',i),'qa-global-needle' FROM n;
INSERT INTO posts(id,board_id,author_id,title,body) VALUES(2001,1,(SELECT id FROM users WHERE role='admin' LIMIT 1),'QA search older','qa-global-needle');
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<205)
INSERT INTO audit_log(actor_id,action,target)
SELECT (SELECT id FROM users WHERE role='admin' LIMIT 1),'qa.search_admin','qa-audit-'||printf('%03d',i) FROM n;
INSERT INTO audit_log(actor_id,action,target) VALUES((SELECT id FROM users WHERE role='admin' LIMIT 1),'qa.other','qa-other-audit');
