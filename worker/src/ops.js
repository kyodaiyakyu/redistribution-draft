// 運用監視（Cronの稼働記録）。小さなキー・値の表を使う
let ready = false;
async function ensureKv(db) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS app_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`).run();
  ready = true;
}

// 通知の記録の表のインデックス（本番で移行が未適用でも、初回のCronで自動作成する）
export const AGG_INDEX_SQL = `CREATE INDEX IF NOT EXISTS idx_picks_agg ON picks(season_id, season_team_id, session_id, season_player_id, salary_at_pick) WHERE voided = 0`;
let idxReady = false;
export async function ensureNotificationIndexes(db) {
  if (idxReady) return;
  await db.batch([
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_notif_status_time ON notification_logs(status, send_after)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_notif_kind_time ON notification_logs(kind, send_after)`),
    db.prepare(AGG_INDEX_SQL),
  ]);
  idxReady = true;
}
export async function kvGet(db, key) {
  await ensureKv(db);
  const r = await db.prepare('SELECT value FROM app_kv WHERE key = ?').bind(key).first();
  if (!r) return null;
  try { return JSON.parse(r.value); } catch { return null; }
}
export async function kvSet(db, key, value) {
  await ensureKv(db);
  await db.prepare(`INSERT INTO app_kv (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, JSON.stringify(value), new Date().toISOString()).run();
}

export async function kvSetIfAbsent(db, key, value) {
  await ensureKv(db);
  await db.prepare(`INSERT INTO app_kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING`).bind(key, JSON.stringify(value), new Date().toISOString()).run();
  return kvGet(db, key);
}

// この間隔より長く止まっていたら「停止していた」とみなす（Cronは毎分）
export const CRON_STALE_MS = 5 * 60 * 1000;

/** Cronが動いた記録の前回分を読む */
export async function lastHeartbeat(db) { return kvGet(db, 'cron_heartbeat'); }

export async function saveHeartbeat(db, nowMs, ok, error) {
  await kvSet(db, 'cron_heartbeat', { at: nowMs, ok, error: error || null });
}

/** 管理画面用の稼働状況 */
export async function getHealth(db, nowMs) {
  const hb = await lastHeartbeat(db);
  const pend = await db.prepare(`SELECT COUNT(*) AS c FROM notification_logs WHERE status = 'pending' AND send_after <= ?`).bind(new Date(nowMs).toISOString()).first();
  const failed = await db.prepare(`SELECT COUNT(*) AS c FROM notification_logs WHERE status = 'failed'`).first();
  const run = await db.prepare(`SELECT COUNT(*) AS c FROM draft_sessions ds JOIN seasons s ON s.id = ds.season_id WHERE ds.status IN ('active','bidding') AND s.status != 'rehearsal'`).first();
  const ageSec = hb ? Math.round((nowMs - hb.at) / 1000) : null;
  return {
    now: nowMs, cron_last_at: hb?.at ?? null, cron_age_sec: ageSec, cron_ok: hb ? hb.ok : null, cron_error: hb?.error ?? null,
    stale: ageSec == null ? true : ageSec * 1000 > 3 * 60 * 1000,
    pending_notifications: pend.c, failed_notifications: failed.c, running_sessions: run.c,
  };
}
