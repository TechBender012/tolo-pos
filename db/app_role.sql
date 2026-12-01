-- The app connects as tolo_app, never as the postgres superuser.
-- tolo_app cannot DELETE or TRUNCATE anything, cannot touch audit_log
-- except to add rows, and cannot disable triggers (it doesn't own the tables).
-- Run as the database owner. :app_password is passed in by setup.js.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tolo_app') THEN
        CREATE ROLE tolo_app LOGIN;
    END IF;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM tolo_app;
GRANT USAGE ON SCHEMA public TO tolo_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO tolo_app;
REVOKE UPDATE ON audit_log, price_history, stock_movements, transaction_line_items, payments FROM tolo_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tolo_app;
