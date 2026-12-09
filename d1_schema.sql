CREATE TABLE settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL DEFAULT '',
                    is_secret INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

CREATE TABLE task_runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    trigger_type TEXT NOT NULL,
                    status TEXT NOT NULL,
                    started_at TEXT NOT NULL,
                    finished_at TEXT,
                    duration_ms INTEGER,
                    exit_code INTEGER,
                    stdout TEXT NOT NULL DEFAULT '',
                    stderr TEXT NOT NULL DEFAULT '',
                    summary TEXT NOT NULL DEFAULT '',
                    notify_status TEXT NOT NULL DEFAULT '',
                    notify_error TEXT NOT NULL DEFAULT '',
                    business_status TEXT NOT NULL DEFAULT 'unknown'
                );

CREATE INDEX idx_task_runs_task_started
                    ON task_runs(task_id, started_at DESC);

CREATE TABLE app_locks (
                    name TEXT PRIMARY KEY,
                    owner TEXT NOT NULL,
                    acquired_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );

CREATE TABLE task_results (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    run_id INTEGER,
                    result_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(run_id) REFERENCES task_runs(id)
                );

CREATE INDEX idx_task_results_task_created
                    ON task_results(task_id, created_at DESC);

CREATE TABLE legacy_imports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    source_path TEXT NOT NULL,
                    table_name TEXT NOT NULL,
                    row_count INTEGER NOT NULL,
                    imported_at TEXT NOT NULL,
                    UNIQUE(source_path, table_name)
                );

CREATE TABLE backtest_details (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  issue_code TEXT NOT NULL,
  draw_date TEXT NOT NULL,
  history_count INTEGER NOT NULL,
  bet_type TEXT NOT NULL,
  red_candidates TEXT NOT NULL,
  blue_candidates TEXT NOT NULL,
  chosen_numbers_json TEXT NOT NULL,
  bet_count INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  hit_red INTEGER NOT NULL,
  hit_blue INTEGER NOT NULL,
  prize_level TEXT NOT NULL,
  return_amount INTEGER NOT NULL,
  review_note TEXT,
  next_adjustment TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(run_id, issue_code)
);

CREATE TABLE backtest_runs (
  run_id TEXT PRIMARY KEY,
  strategy_version TEXT NOT NULL,
  start_issue TEXT NOT NULL,
  end_issue TEXT NOT NULL,
  issue_count INTEGER NOT NULL,
  total_budget INTEGER NOT NULL,
  total_return INTEGER NOT NULL,
  second_prize_hits INTEGER NOT NULL,
  notes_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE cp_prediction_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_code TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  plan_type TEXT NOT NULL,
  bet_type TEXT NOT NULL,
  budget INTEGER NOT NULL DEFAULT 0,
  ticket_count INTEGER NOT NULL DEFAULT 0,
  bet_count INTEGER NOT NULL DEFAULT 0,
  cost INTEGER NOT NULL DEFAULT 0,
  blues TEXT NOT NULL,
  summary_json TEXT,
  reason_json TEXT,
  status TEXT NOT NULL DEFAULT 'predicted',
  draw_date TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(issue_code, plan_type)
);

CREATE TABLE cp_prediction_ticket_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_code TEXT NOT NULL,
  plan_id INTEGER NOT NULL,
  ticket_id INTEGER NOT NULL,
  draw_date TEXT NOT NULL,
  draw_reds TEXT NOT NULL,
  draw_blue TEXT NOT NULL,
  hit_red INTEGER NOT NULL,
  hit_blue INTEGER NOT NULL,
  prize_level TEXT NOT NULL,
  return_amount INTEGER NOT NULL,
  prize_breakdown_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(issue_code, ticket_id),
  FOREIGN KEY(plan_id) REFERENCES cp_prediction_plans(id),
  FOREIGN KEY(ticket_id) REFERENCES cp_prediction_tickets(id)
);

CREATE TABLE cp_prediction_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL,
  ticket_no INTEGER NOT NULL,
  label TEXT,
  reds TEXT NOT NULL,
  blues TEXT NOT NULL,
  bet_count INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(plan_id, ticket_no),
  FOREIGN KEY(plan_id) REFERENCES cp_prediction_plans(id)
);

CREATE TABLE cp_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_code TEXT NOT NULL UNIQUE,
  strategy_version TEXT NOT NULL,
  bet_type TEXT NOT NULL,
  reds TEXT NOT NULL,
  blues TEXT NOT NULL,
  bet_count INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  reason_json TEXT,
  status TEXT NOT NULL DEFAULT 'predicted',
  draw_date TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE ssq_draws (
  issue_code TEXT PRIMARY KEY,
  draw_date TEXT NOT NULL,
  draw_week TEXT,
  year INTEGER,
  sub_code TEXT,
  red1 INTEGER NOT NULL,
  red2 INTEGER NOT NULL,
  red3 INTEGER NOT NULL,
  red4 INTEGER NOT NULL,
  red5 INTEGER NOT NULL,
  red6 INTEGER NOT NULL,
  blue INTEGER NOT NULL,
  red_sum INTEGER NOT NULL,
  total_sum INTEGER NOT NULL,
  source_url TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_backtest_details_run_issue ON backtest_details(run_id, issue_code);

CREATE INDEX idx_cp_prediction_plans_status_issue
  ON cp_prediction_plans(status, issue_code DESC, plan_type);

CREATE INDEX idx_cp_prediction_ticket_results_issue
  ON cp_prediction_ticket_results(issue_code DESC, plan_id);

CREATE INDEX idx_cp_prediction_tickets_plan_id
  ON cp_prediction_tickets(plan_id, ticket_no);

CREATE INDEX idx_cp_predictions_status_issue ON cp_predictions(status, issue_code DESC);

CREATE INDEX idx_ssq_draws_draw_date ON ssq_draws(draw_date DESC);

CREATE INDEX idx_ssq_draws_year ON ssq_draws(year DESC);

CREATE TABLE market_business_analysis_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER NOT NULL,
            merchant_id TEXT,
            store_id TEXT,
            store_name TEXT,
            business_amtn TEXT,
            has_issue INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE market_business_analysis_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL,
            status TEXT NOT NULL,
            checked_store_count INTEGER NOT NULL DEFAULT 0,
            issue_count INTEGER NOT NULL DEFAULT 0,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE market_stores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            merchant_id TEXT NOT NULL,
            store_id TEXT NOT NULL,
            store_name TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(merchant_id, store_id)
        );

CREATE TABLE market_summary_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER NOT NULL,
            merchant_id TEXT,
            store_id TEXT,
            store_name TEXT,
            date_str TEXT,
            date_key TEXT,
            store_receive_amtn TEXT,
            subsidy_store_receive_amtn TEXT,
            subsidy_store_receive_amtn_new TEXT,
            has_issue INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE market_summary_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL,
            target_date TEXT NOT NULL,
            root_merchant_id TEXT,
            status TEXT NOT NULL,
            checked_store_count INTEGER NOT NULL DEFAULT 0,
            issue_count INTEGER NOT NULL DEFAULT 0,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE maskphone_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL,
            status TEXT NOT NULL,
            monitor TEXT,
            agent TEXT,
            all_count INTEGER,
            using_count INTEGER,
            will_release_count INTEGER,
            other_using_count INTEGER,
            focus_used_count INTEGER,
            occupied_count INTEGER,
            threshold REAL,
            retry_attempt INTEGER,
            max_attempts INTEGER,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE merchant_summary_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER NOT NULL,
            merchant_id TEXT,
            store_id TEXT,
            store_name TEXT,
            date_str TEXT,
            date_key TEXT,
            store_receive_amtn TEXT,
            subsidy_store_receive_amtn TEXT,
            subsidy_store_receive_amtn_new TEXT,
            has_issue INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE merchant_summary_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL,
            target_date TEXT NOT NULL,
            root_merchant_id TEXT,
            status TEXT NOT NULL,
            checked_store_count INTEGER NOT NULL DEFAULT 0,
            issue_count INTEGER NOT NULL DEFAULT 0,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE "take_out_stores" (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    merchant_id TEXT NOT NULL,
    store_id TEXT NOT NULL,
    store_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(merchant_id, store_id)
);

CREATE TABLE takeout_business_analysis_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id INTEGER NOT NULL,
            merchant_id TEXT,
            store_id TEXT,
            store_name TEXT,
            total_business_amtn TEXT,
            total_receive_amtn TEXT,
            has_issue INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE TABLE takeout_business_analysis_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL,
            status TEXT NOT NULL,
            checked_store_count INTEGER NOT NULL DEFAULT 0,
            issue_count INTEGER NOT NULL DEFAULT 0,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE INDEX idx_market_business_analysis_records_run_id ON market_business_analysis_records(run_id);

CREATE INDEX idx_market_business_analysis_records_store_id ON market_business_analysis_records(store_id);

CREATE INDEX idx_market_business_analysis_runs_ts ON market_business_analysis_runs(run_ts);

CREATE INDEX idx_market_stores_merchant_id ON market_stores(merchant_id);

CREATE INDEX idx_market_stores_store_id ON market_stores(store_id);

CREATE INDEX idx_market_summary_records_run_id ON market_summary_records(run_id);

CREATE INDEX idx_market_summary_records_store_date ON market_summary_records(store_id, date_key);

CREATE INDEX idx_market_summary_runs_ts ON market_summary_runs(run_ts);

CREATE INDEX idx_maskphone_runs_run_ts ON maskphone_runs(run_ts);

CREATE INDEX idx_merchant_summary_records_run_id ON merchant_summary_records(run_id);

CREATE INDEX idx_merchant_summary_records_store_date ON merchant_summary_records(store_id, date_key);

CREATE INDEX idx_merchant_summary_runs_ts ON merchant_summary_runs(run_ts);

CREATE INDEX idx_take_out_stores_merchant_id ON take_out_stores(merchant_id);

CREATE INDEX idx_take_out_stores_store_id ON take_out_stores(store_id);

CREATE INDEX idx_takeout_business_analysis_records_run_id ON takeout_business_analysis_records(run_id);

CREATE INDEX idx_takeout_business_analysis_records_store_id ON takeout_business_analysis_records(store_id);

CREATE INDEX idx_takeout_business_analysis_runs_ts ON takeout_business_analysis_runs(run_ts);

CREATE TABLE reconcile_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            check_date TEXT NOT NULL,
            run_ts TEXT NOT NULL,
            status TEXT NOT NULL,
            takeout_api_count INTEGER,
            takeout_shence_count INTEGER,
            takeout_diff INTEGER,
            takeout_alert INTEGER,
            market_api_count INTEGER,
            market_shence_count INTEGER,
            market_diff INTEGER,
            market_alert INTEGER,
            message TEXT,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

CREATE INDEX idx_reconcile_runs_check_date ON reconcile_runs(check_date, run_ts);

CREATE TABLE dlt_history (
    lottery_draw_num TEXT PRIMARY KEY,
    lottery_draw_time TEXT NOT NULL,
    lottery_draw_result TEXT NOT NULL,
    front_1 TEXT NOT NULL,
    front_2 TEXT NOT NULL,
    front_3 TEXT NOT NULL,
    front_4 TEXT NOT NULL,
    front_5 TEXT NOT NULL,
    back_1 TEXT NOT NULL,
    back_2 TEXT NOT NULL
, poolBalanceAfterdraw TEXT);

CREATE TABLE dlt_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draw_num TEXT NOT NULL,
    plan_time TEXT NOT NULL,
    budget REAL NOT NULL,
    strategy_model TEXT NOT NULL,
    front_core TEXT,
    front_secondary TEXT,
    back_core TEXT,
    main_ticket_type TEXT,
    main_front TEXT,
    main_back TEXT,
    singles_count INTEGER DEFAULT 0,
    singles_detail TEXT,
    logic_text TEXT,
    version TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(draw_num, plan_time)
);

CREATE TABLE dlt_results (
    draw_num TEXT PRIMARY KEY,
    draw_time TEXT NOT NULL,
    front_1 TEXT NOT NULL,
    front_2 TEXT NOT NULL,
    front_3 TEXT NOT NULL,
    front_4 TEXT NOT NULL,
    front_5 TEXT NOT NULL,
    back_1 TEXT NOT NULL,
    back_2 TEXT NOT NULL,
    raw_result TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE dlt_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draw_num TEXT NOT NULL,
    review_time TEXT NOT NULL,
    plan_id INTEGER,
    top_prize_level TEXT,
    prize_amount REAL DEFAULT 0,
    main_hit_summary TEXT,
    ref_hit_summary TEXT,
    comparison_text TEXT,
    miss_reason TEXT,
    fix_direction TEXT,
    review_text TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(plan_id) REFERENCES dlt_plans(id) ON DELETE SET NULL
);

CREATE TABLE dlt_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    draw_num TEXT NOT NULL,
    ticket_type TEXT NOT NULL,
    ticket_label TEXT,
    front_1 TEXT NOT NULL,
    front_2 TEXT NOT NULL,
    front_3 TEXT NOT NULL,
    front_4 TEXT NOT NULL,
    front_5 TEXT NOT NULL,
    back_1 TEXT NOT NULL,
    back_2 TEXT NOT NULL,
    is_additional INTEGER DEFAULT 0,
    cost REAL DEFAULT 2,
    hit_front_count INTEGER,
    hit_back_count INTEGER,
    prize_level TEXT,
    prize_amount REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(plan_id) REFERENCES dlt_plans(id) ON DELETE CASCADE
);

CREATE INDEX idx_dlt_history_draw_time ON dlt_history(lottery_draw_time);

CREATE INDEX idx_dlt_plans_draw_num ON dlt_plans(draw_num);

CREATE INDEX idx_dlt_results_draw_time ON dlt_results(draw_time);

CREATE INDEX idx_dlt_reviews_draw_num ON dlt_reviews(draw_num);

CREATE INDEX idx_dlt_tickets_draw_num ON dlt_tickets(draw_num);

CREATE INDEX idx_dlt_tickets_plan_id ON dlt_tickets(plan_id);

CREATE TABLE telegram_updates (
                    update_id INTEGER PRIMARY KEY,
                    message_id INTEGER,
                    chat_id TEXT NOT NULL,
                    chat_type TEXT NOT NULL DEFAULT '',
                    chat_title TEXT NOT NULL DEFAULT '',
                    message_thread_id INTEGER,
                    from_id TEXT NOT NULL DEFAULT '',
                    from_name TEXT NOT NULL DEFAULT '',
                    text TEXT NOT NULL DEFAULT '',
                    is_mention INTEGER NOT NULL DEFAULT 0,
                    message_date TEXT NOT NULL DEFAULT '',
                    received_at TEXT NOT NULL,
                    raw_json TEXT NOT NULL
                );

CREATE INDEX idx_telegram_updates_received
                    ON telegram_updates(received_at DESC);

CREATE INDEX idx_telegram_updates_chat
                    ON telegram_updates(chat_id, received_at DESC);

CREATE TABLE ai_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    chat_id TEXT NOT NULL,
                    message_thread_id INTEGER,
                    session_key TEXT NOT NULL UNIQUE,
                    session_summary TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                , provider_session_id TEXT NOT NULL DEFAULT '', provider_model TEXT NOT NULL DEFAULT '', context_snapshot_hash TEXT NOT NULL DEFAULT '');

CREATE INDEX idx_ai_sessions_task_chat
                    ON ai_sessions(task_id, chat_id, message_thread_id);

CREATE TABLE ai_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER NOT NULL,
                    update_id INTEGER,
                    role TEXT NOT NULL,
                    message_text TEXT NOT NULL DEFAULT '',
                    include_in_context INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(session_id) REFERENCES ai_sessions(id)
                );

CREATE UNIQUE INDEX idx_ai_messages_update
                    ON ai_messages(update_id)
                    WHERE update_id IS NOT NULL;

CREATE INDEX idx_ai_messages_session_created
                    ON ai_messages(session_id, created_at DESC, id DESC);

CREATE TABLE ai_jobs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER,
                    update_id INTEGER,
                    task_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    status TEXT NOT NULL,
                    request_text TEXT NOT NULL DEFAULT '',
                    files_touched_json TEXT NOT NULL DEFAULT '[]',
                    verification_status TEXT NOT NULL DEFAULT '',
                    verification_output TEXT NOT NULL DEFAULT '',
                    reply_text TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(session_id) REFERENCES ai_sessions(id)
                );

CREATE INDEX idx_ai_jobs_task_created
                    ON ai_jobs(task_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS builder_reports (
  date TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  html_content TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_builder_reports_created
  ON builder_reports(created_at DESC);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
  ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  rate_key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);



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
