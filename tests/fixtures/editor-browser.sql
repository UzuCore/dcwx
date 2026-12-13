-- Disposable local browser E2E fixture; never apply to production.
UPDATE settings SET value='1' WHERE key='site_content_enabled';
INSERT INTO site_content(kind,slug,title,body,enabled,updated_by)
SELECT 'popup','qa-editor-popup','QA Browser Popup','Disposable browser fixture',1,id FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1;
INSERT INTO site_content(kind,slug,title,body,enabled,updated_by)
SELECT 'popup','qa-editor-popup-next','QA Second Popup','Disposable browser fixture',1,id FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1;
INSERT INTO boards(slug,group_id,name,enabled,skin,page_size,list_level,read_level,write_level,comment_level,download_level,gallery_preview,upload_count,upload_bytes,upload_level)
SELECT 'qa-gallery',group_id,'QA Gallery',1,'gallery',20,0,0,2,2,2,1,10,20000000,2 FROM boards WHERE slug='free';
INSERT INTO posts(board_id,author_id,title,body)
SELECT (SELECT id FROM boards WHERE slug='qa-gallery'),id,'QA expiry second','Disposable gallery fixture' FROM users WHERE role='admin' AND active=1 ORDER BY id LIMIT 1;
