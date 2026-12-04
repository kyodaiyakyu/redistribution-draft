-- KBS再分配ドラフト 初期スキーマ
PRAGMA foreign_keys = ON;

-- ===== マスタ =====
CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  year INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'setup',           -- setup / drafting / completed / archived
  salary_cap INTEGER NOT NULL DEFAULT 430000,      -- 万円
  shihaka_limit INTEGER NOT NULL DEFAULT 70,
  night_pause_enabled INTEGER NOT NULL DEFAULT 1,
  night_pause_start TEXT NOT NULL DEFAULT '00:00', -- JST
  night_pause_end TEXT NOT NULL DEFAULT '06:00',
  reminder_before_min INTEGER NOT NULL DEFAULT 120,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE franchises (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE season_teams (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  franchise_id INTEGER NOT NULL REFERENCES franchises(id),
  name TEXT NOT NULL,
  short_name TEXT,
  color TEXT,
  owner_name TEXT,
  pin_hash TEXT,
  discord_user_id TEXT,
  auto_mode TEXT NOT NULL DEFAULT 'queue_then_pass', -- queue_then_pass / pass
  UNIQUE (season_id, franchise_id)
);

CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  npb_id TEXT UNIQUE,
  ext_key TEXT,
  name TEXT NOT NULL,
  name_kana TEXT,
  birth_date TEXT,
  throws TEXT,
  bats TEXT
);
CREATE INDEX idx_players_name ON players(name);

CREATE TABLE season_players (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  player_id INTEGER NOT NULL REFERENCES players(id),
  pool TEXT NOT NULL,                  -- redistribution / newcomer
  roster_class TEXT NOT NULL,          -- shihaka / ikusei
  npb_team_code TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active / mlb / retired / other
  position TEXT,                       -- 投手 / 捕手 / 内野手 / 外野手
  pitcher_role TEXT,                   -- 先発 / 中継ぎ
  salary INTEGER NOT NULL DEFAULT 0,   -- 万円
  newcomer_type TEXT,                  -- draft / ikusei_draft / foreign / other
  uniform_no TEXT,
  note TEXT,
  UNIQUE (season_id, player_id)
);
CREATE INDEX idx_sp_season ON season_players(season_id, pool, roster_class);

CREATE TABLE player_stats (
  player_id INTEGER NOT NULL REFERENCES players(id),
  year INTEGER NOT NULL,
  level TEXT NOT NULL,   -- first / farm
  kind TEXT NOT NULL,    -- batting / pitching
  team_code TEXT,
  data_json TEXT NOT NULL,
  PRIMARY KEY (player_id, year, level, kind)
);

-- ===== ドラフト =====
CREATE TABLE draft_sessions (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  kind TEXT NOT NULL,                 -- redistribution_shihaka / redistribution_ikusei / newcomer_shihaka / newcomer_ikusei
  seq INTEGER NOT NULL,
  label TEXT NOT NULL,
  pool TEXT NOT NULL,
  roster_class TEXT NOT NULL,
  has_first_round_bid INTEGER NOT NULL DEFAULT 0,
  cap_applies INTEGER NOT NULL DEFAULT 0,
  counts_shihaka_limit INTEGER NOT NULL DEFAULT 0,
  max_rounds INTEGER,
  time_limit_min INTEGER NOT NULL DEFAULT 1440,
  queue_time_limit_min INTEGER,
  status TEXT NOT NULL DEFAULT 'pending', -- pending / bidding / active / paused / completed
  current_round INTEGER NOT NULL DEFAULT 1,
  current_pos INTEGER NOT NULL DEFAULT 0,  -- 巡内の位置(0始まり)
  current_team_id INTEGER,
  turn_started_at TEXT,
  deadline_at TEXT,
  reminded_at TEXT,
  paused_remaining_ms INTEGER,
  UNIQUE (season_id, kind)
);

CREATE TABLE draft_orders (
  session_id INTEGER NOT NULL REFERENCES draft_sessions(id),
  slot INTEGER NOT NULL,
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  PRIMARY KEY (session_id, slot)
);

CREATE TABLE bid_rounds (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES draft_sessions(id),
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open / closed / resolved
  deadline_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (session_id, attempt)
);

CREATE TABLE bids (
  id INTEGER PRIMARY KEY,
  bid_round_id INTEGER NOT NULL REFERENCES bid_rounds(id),
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  season_player_id INTEGER NOT NULL REFERENCES season_players(id),
  result TEXT NOT NULL DEFAULT 'pending', -- pending / won / lost
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (bid_round_id, season_team_id)
);

CREATE TABLE picks (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  session_id INTEGER NOT NULL REFERENCES draft_sessions(id),
  round INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  season_player_id INTEGER REFERENCES season_players(id),
  method TEXT NOT NULL, -- manual / auto_queue / pass_timeout / pass_limit / bid / admin
  salary_at_pick INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT,
  voided INTEGER NOT NULL DEFAULT 0
);
-- 同一年度で同じ選手は1回だけ（二重指名防止の最終防衛線）
CREATE UNIQUE INDEX uq_picks_player ON picks(season_id, season_player_id) WHERE voided = 0 AND season_player_id IS NOT NULL;
-- 同一セッション・巡目で同じチームは1回だけ
CREATE UNIQUE INDEX uq_picks_turn ON picks(session_id, round, season_team_id) WHERE voided = 0;
CREATE INDEX idx_picks_team ON picks(season_team_id);

CREATE TABLE team_session_states (
  session_id INTEGER NOT NULL REFERENCES draft_sessions(id),
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  finished INTEGER NOT NULL DEFAULT 0,
  finished_reason TEXT, -- self / limit70 / admin
  PRIMARY KEY (session_id, season_team_id)
);

CREATE TABLE queue_entries (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES draft_sessions(id),
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  season_player_id INTEGER NOT NULL REFERENCES season_players(id),
  priority INTEGER NOT NULL,
  UNIQUE (session_id, season_team_id, season_player_id)
);

-- ===== 運用 =====
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL,          -- team / admin
  season_team_id INTEGER,
  expires_at TEXT NOT NULL
);

CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY,
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE notification_logs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending / sent / failed
  send_after TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  kind TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
