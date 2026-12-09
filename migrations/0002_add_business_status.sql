-- Apply once to existing Cloudflare D1 databases created before business_status.
-- Fresh databases receive this column from d1_schema.sql.
ALTER TABLE task_runs ADD COLUMN business_status TEXT NOT NULL DEFAULT 'unknown';
