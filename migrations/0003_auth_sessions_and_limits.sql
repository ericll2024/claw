-- Dedicated session storage & atomic rate-limit counters.
-- Also clean up accumulated temporary captcha/challenge keys and protect secret settings flags.

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  rate_key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);

DELETE FROM settings WHERE key LIKE 'captcha.%' OR key LIKE 'login.challenge.%' OR key LIKE 'login.fail.%';
UPDATE settings SET is_secret = 1 WHERE key IN ('builders.trigger_token', 'mfood.login.token');
