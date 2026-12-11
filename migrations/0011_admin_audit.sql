-- Exact action filters and cursor pagination in the administrator audit log.
CREATE INDEX audit_action_cursor_idx ON audit_log(action,id DESC);
