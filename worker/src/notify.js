// 通知（Discord Webhook）。キューに積み、送信可能時刻を過ぎたものを送る
import { parseDiscordIds } from './logic.js';

// dedupeKey は `種別:セッションID:...` の形。リハーサル用シーズンのセッションなら送信せず skipped にする
const SESSION_KEY = /^(?:start|pause|resume|turn|redo|done|pick|fin|auto|remind|bidopen|bidclose|lottery):(\d+)/;

export async function queueNotification(db, { kind, dedupeKey, sendAfter, teamId, text }) {
  let status = 'pending';
  const m = SESSION_KEY.exec(dedupeKey || '');
  if (m) {
    const r = await db.prepare(`SELECT s.status FROM draft_sessions ds JOIN seasons s ON s.id = ds.season_id WHERE ds.id = ?`).bind(Number(m[1])).first();
    if (r?.status === 'rehearsal') status = 'skipped';
  }
  await db.prepare(`INSERT INTO notification_logs (kind, dedupe_key, payload, status, send_after)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`)
    .bind(kind, dedupeKey || null, JSON.stringify({ teamId: teamId || null, text }), status, new Date(sendAfter || Date.now()).toISOString())
    .run();
}

async function postDiscord(webhookUrl, content) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, allowed_mentions: { parse: ['users'] } }),
  });
  return res.ok;
}

/** 送信待ちの通知を送る（1回あたり最大20件。無料プランの外部リクエスト上限50件/回に配慮） */
export async function flushNotifications(env, nowMs = Date.now()) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT * FROM notification_logs WHERE status = 'pending' AND send_after <= ? ORDER BY id LIMIT 20`)
    .bind(new Date(nowMs).toISOString()).all();
  if (!results.length) return 0;
  const webhook = env.DISCORD_WEBHOOK_URL;
  let sent = 0;
  for (const n of results) {
    const payload = JSON.parse(n.payload);
    let text = payload.text;
    if (payload.teamId) {
      const t = await db.prepare('SELECT discord_user_id FROM season_teams WHERE id = ?').bind(payload.teamId).first();
      const mentions = parseDiscordIds(t?.discord_user_id).map((id) => `<@${id}>`).join(' ');
      if (mentions) text = `${mentions} ${text}`;
    }
    let ok = true;
    if (webhook) {
      try { ok = await postDiscord(webhook, text); } catch { ok = false; }
    }
    await db.prepare(`UPDATE notification_logs SET status = ?, sent_at = ? WHERE id = ?`)
      .bind(ok ? 'sent' : 'failed', new Date(nowMs).toISOString(), n.id).run();
    if (ok) sent++;
  }
  return sent;
}
