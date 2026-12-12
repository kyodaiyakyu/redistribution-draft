-- スタメン・投手陣（アプリが初回利用時に自動作成もするため、手動適用は任意）
CREATE TABLE IF NOT EXISTS lineups (
  season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
  slot TEXT NOT NULL,           -- B1..B9(打順) / BE1..BE4(ベンチ入り・野手の控え) / SP1..SP6(先発) / RP1..RP6(中継ぎ) / CL(抑え)
  season_player_id INTEGER NOT NULL REFERENCES season_players(id),
  pos TEXT,                     -- 打順のみ: 捕/一/二/三/遊/左/中/右/DH
  PRIMARY KEY (season_team_id, slot)
);
