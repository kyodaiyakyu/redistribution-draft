-- /api/state の集計用の被覆インデックス（アプリが自動作成もするため手動適用は任意）
CREATE INDEX IF NOT EXISTS idx_picks_agg ON picks(season_id, season_team_id, session_id, season_player_id, salary_at_pick) WHERE voided = 0;
