-- Safe for existing databases. The table is also included in d1_schema.sql.
CREATE TABLE IF NOT EXISTS app_locks (
  name TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
