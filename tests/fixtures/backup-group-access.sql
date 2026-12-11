-- Disposable E2E fixture only; verify restore of nonempty grant tables.
UPDATE board_groups SET members_only=1 WHERE name='QA Restricted Group';
INSERT INTO group_members(group_id,user_id) SELECT g.id,u.id FROM board_groups g CROSS JOIN users u WHERE g.name='QA Restricted Group' AND u.username='qa_service_owner';
INSERT INTO staff_menu_grants(user_id,menu) SELECT id,'storage' FROM users WHERE username='qa_service_staff';
