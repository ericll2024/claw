CREATE TABLE IF NOT EXISTS crowd_consensus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lottery_type TEXT NOT NULL,
  issue_code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  sample_size INTEGER NOT NULL DEFAULT 0,
  pick_counts_json TEXT NOT NULL DEFAULT '{}',
  kill_counts_json TEXT NOT NULL DEFAULT '{}',
  hot_crowd_nums TEXT NOT NULL DEFAULT '',
  cold_crowd_nums TEXT NOT NULL DEFAULT '',
  raw_meta_json TEXT NOT NULL DEFAULT '{}',
  fetched_at TEXT NOT NULL,
  UNIQUE(lottery_type, issue_code)
);

CREATE INDEX IF NOT EXISTS idx_crowd_consensus_lookup
  ON crowd_consensus(lottery_type, issue_code DESC);
