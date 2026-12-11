-- Only execute in the isolated E2E database after validating the retention window.
UPDATE posts SET trashed_at=unixepoch()-604801 WHERE deleted=1 AND trashed_at IS NOT NULL;
UPDATE attachments SET purge_after=unixepoch()-1 WHERE state='active' AND purge_after IS NOT NULL;
