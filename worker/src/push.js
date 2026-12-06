// Webプッシュ通知（RFC 8030/8291/8292）。送り先は「手番」「締切前」の通知を受けるチームの端末
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { kvSetIfAbsent } from './ops.js';

// 購読の送り先として許す配信サービス（任意のURLへサーバーから送信させないため）
const PUSH_HOSTS = [/(^|\.)googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function endpointAllowed(url) {
  let u; try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && PUSH_HOSTS.some((r) => r.test(u.hostname));
}

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64u = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };

/** VAPID鍵。環境変数があればそれを使い、なければ最初の1回だけ作ってDBに保存する */
export async function getVapid(env) {
  const subject = env.VAPID_SUBJECT || 'https://redistribution-draft.kyodaiyakyu.workers.dev';
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { subject, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = new Uint8Array(65); raw[0] = 4; raw.set(fromB64u(jwk.x), 1); raw.set(fromB64u(jwk.y), 33);
  const v = await kvSetIfAbsent(env.DB, 'vapid', { publicKey: b64u(raw), privateKey: jwk.d }); // 同時に作られても先に保存された方を使う
  return { subject, publicKey: v.publicKey, privateKey: v.privateKey };
}

/** 1チームの全端末へ送る。無効になった端末(404/410)は削除。戻り値: {sent, failed, total} */
export async function sendPushToTeam(env, teamId, msg, vapid = null, max = 5) {
  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subscriptions WHERE season_team_id = ? ORDER BY id DESC LIMIT ?').bind(teamId, max).all();
  if (!subs.length) return { sent: 0, failed: 0, total: 0 };
  const v = vapid || await getVapid(env);
  let sent = 0; let failed = 0;
  for (const s of subs) {
    try {
      if (!endpointAllowed(s.endpoint)) { await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(s.id).run(); continue; }
      const payload = await buildPushPayload(
        { data: JSON.stringify(msg), options: { ttl: 3600, urgency: 'high' } },
        { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } }, v);
      const res = await fetch(s.endpoint, payload);
      if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(s.id).run();
      else if (res.ok) sent++; else failed++;
    } catch (e) { failed++; console.error('push error', String(e && e.message || e)); }
  }
  return { sent, failed, total: subs.length };
}

const TITLE = { turn: '手番のお知らせ', remind: '締切が近づいています' };

/** 手番・リマインドの通知（チームが決まっているもの）を、そのチームの端末へ送る。1回の実行で最大 limit 件まで */
export async function pushPending(env, nowMs = Date.now(), limit = 3) {
  const db = env.DB;
  const { results } = await db.prepare(`SELECT id, kind, payload FROM notification_logs
    WHERE kind IN ('turn', 'remind') AND send_after >= ? AND send_after <= ? AND status != 'skipped'
      AND json_extract(payload, '$.teamId') IS NOT NULL AND json_extract(payload, '$.pushed') IS NULL
    ORDER BY id LIMIT ?`).bind(new Date(nowMs - 30 * 60000).toISOString(), new Date(nowMs).toISOString(), limit).all();
  let n = 0;
  for (const r of results) {
    // 二重送信を避けるため、送る前に「送信済み」の印を付ける
    await db.prepare(`UPDATE notification_logs SET payload = json_set(payload, '$.pushed', json('true')) WHERE id = ?`).bind(r.id).run();
    const p = JSON.parse(r.payload);
    const out = await sendPushToTeam(env, p.teamId, { title: TITLE[r.kind] || 'KBS ドラフト', body: p.text, url: '/play', tag: `${r.kind}` });
    n += out.sent;
  }
  return n;
}
