import { Hono } from 'hono';
import {
  AppError, iso, getSession, getSeason, getBaseOrder, getTeamStats, getSeasonAggregates, getSeasonPlayer,
  advance, manualPick, proxyCandidate, proxyPick, voidAndRedo, finishTeam, handleTimeout, processTimeouts,
  openBidRound, submitBid, closeBidRound, resolveContest, teamsNeedingBid, voidPick, pauseOf, setFinished,
} from './engine.js';
import { computeDeadline, normalizeName, parseDiscordIds } from './logic.js';
import { flushNotifications, queueNotification } from './notify.js';
import { getVapid, endpointAllowed, fromB64u, sendPushToTeam, pushPending } from './push.js';
import { lastHeartbeat, saveHeartbeat, getHealth, CRON_STALE_MS, ensureNotificationIndexes } from './ops.js';
import { previewPlayerImport, commitPlayerImport, importStats } from './importer.js';

const app = new Hono();

// ===== 共通 =====
app.onError((err, c) => {
  if (err instanceof AppError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'サーバーエラー: ' + err.message }, 500);
});

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const pinHash = (env, teamId, pin) => {
  if (!env.PIN_SALT) throw new AppError('サーバーにPIN_SALTが設定されていません。Cloudflareの変数とシークレットに PIN_SALT を追加してください');
  return sha256(`${pin}:${teamId}:${env.PIN_SALT}`);
};
const now = () => Date.now();

async function audit(db, actor, action, detail) {
  await db.prepare('INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)').bind(actor, action, JSON.stringify(detail ?? null)).run();
}

async function currentSeason(db, seasonId) {
  if (seasonId) return getSeason(db, seasonId);
  return db.prepare(`SELECT * FROM seasons WHERE status NOT IN ('archived', 'rehearsal') ORDER BY year DESC LIMIT 1`).first()
    || db.prepare(`SELECT * FROM seasons WHERE status != 'rehearsal' ORDER BY year DESC LIMIT 1`).first();
}

// 検索エンジンに載せない（APIの応答にも付ける）
app.use('*', async (c, next) => { await next(); c.header('X-Robots-Tag', 'noindex, nofollow, noarchive'); });

// 認証ミドルウェア
async function authOf(c) {
  const h = c.req.header('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  const row = await c.env.DB.prepare('SELECT * FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').bind(await sha256(token), iso(now())).first();
  return row;
}
const requireTeam = async (c, next) => {
  const a = await authOf(c);
  if (!a || a.role !== 'team') return c.json({ error: 'チームでログインしてください' }, 401);
  c.set('auth', a);
  await next();
};
const requireAdmin = async (c, next) => {
  const a = await authOf(c);
  if (!a || a.role !== 'admin') return c.json({ error: '管理者でログインしてください' }, 401);
  c.set('auth', a);
  await next();
};
const flushAll = async (env) => { await flushNotifications(env); try { await pushPending(env); } catch (e) { console.error('push error', e); } };
const afterWrite = (c) => c.executionCtx?.waitUntil?.(flushAll(c.env));

// ===== 公開API =====
app.get('/api/seasons', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT id, year, name, status FROM seasons ORDER BY year DESC').all();
  return c.json(results);
});

app.get('/api/state', async (c) => {
  const db = c.env.DB;
  const season = await currentSeason(db, c.req.query('season'));
  if (!season) return c.json({ season: null, teams: [], sessions: [], now: now() });
  const { results: teams } = await db.prepare(`SELECT id, franchise_id, name, short_name, color, owner_name,
      (pin_hash IS NOT NULL) AS has_pin FROM season_teams WHERE season_id = ? ORDER BY id`).bind(season.id).all();
  const { results: sessions } = await db.prepare(`SELECT id, kind, seq, label, pool, roster_class, has_first_round_bid, cap_applies,
      counts_shihaka_limit, max_rounds, time_limit_min, queue_time_limit_min, status, current_round, current_pos, current_team_id,
      turn_started_at, deadline_at, paused_remaining_ms FROM draft_sessions WHERE season_id = ? ORDER BY seq`).bind(season.id).all();
  for (const s of sessions) s.order = await getBaseOrder(db, s.id);
  // 選択終了したチーム（指名表にグレーで表示する）。指名の記録が増えない変化なので /api/state で配る
  const fin = sessions.length ? (await db.prepare(`SELECT session_id, season_team_id FROM team_session_states WHERE finished = 1 AND session_id IN (${sessions.map(() => '?').join(',')})`).bind(...sessions.map((x) => x.id)).all()).results : [];
  for (const s of sessions) s.finished = fin.filter((f) => f.session_id === s.id).map((f) => f.season_team_id);
  const { stats, pickVersion } = await getSeasonAggregates(db, season.id, sessions, teams);
  const { salary_cap, shihaka_limit, night_pause_enabled, night_pause_start, night_pause_end, reminder_before_min } = season;
  return c.json({ season: { id: season.id, year: season.year, name: season.name, status: season.status, salary_cap, shihaka_limit, night_pause_enabled, night_pause_start, night_pause_end, reminder_before_min }, teams, sessions, stats, pickVersion, now: now() });
});

const PICK_COLS = `p.id, p.session_id, p.round, p.pos, p.season_team_id, p.season_player_id, p.method, p.salary_at_pick, p.created_at,
  pl.name AS player_name, sp.player_id, sp.position, sp.pitcher_role, sp.npb_team_code, sp.roster_class, sp.status AS player_status`;

app.get('/api/picks', async (c) => {
  const db = c.env.DB;
  const season = await currentSeason(db, c.req.query('season'));
  if (!season) return c.json([]);
  const { results } = await db.prepare(`SELECT ${PICK_COLS} FROM picks p
    LEFT JOIN season_players sp ON sp.id = p.season_player_id LEFT JOIN players pl ON pl.id = sp.player_id
    WHERE p.season_id = ? AND p.voided = 0 ORDER BY p.session_id, p.round, p.pos`).bind(season.id).all();
  return c.json(results);
});

// 変化の少ない一覧は、短時間だけ Cloudflare のキャッシュに載せて、D1 の読み取りを減らす
async function edgeCached(c, ttl, produce) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(new URL(c.req.url).toString(), { method: 'GET' });
  if (cache) { try { const hit = await cache.match(key); if (hit) return hit; } catch { /* キャッシュが使えなくても動く */ } }
  const data = await produce();
  const res = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json; charset=UTF-8', 'Cache-Control': `public, max-age=${ttl}` } });
  if (cache) { try { c.executionCtx.waitUntil(cache.put(key, res.clone())); } catch { /* 同上 */ } }
  return res;
}

app.get('/api/players', async (c) => {
  const db = c.env.DB;
  const season = await currentSeason(db, c.req.query('season'));
  if (!season) return c.json([]);
  if (c.req.query('base') === '1') { // 指名済み(drafted_by)を含まない軽い版。指名済みは画面側で picks から付ける
    return edgeCached(c, 120, async () => (await db.prepare(`SELECT sp.id, sp.player_id, pl.name, pl.name_kana, pl.birth_date, pl.throws, pl.bats, sp.pool, sp.roster_class,
        sp.npb_team_code, sp.status, sp.position, sp.pitcher_role, sp.salary, sp.newcomer_type, sp.uniform_no, sp.note
      FROM season_players sp JOIN players pl ON pl.id = sp.player_id WHERE sp.season_id = ? ORDER BY sp.salary DESC, pl.name`).bind(season.id).all()).results);
  }
  const { results } = await db.prepare(`SELECT sp.id, sp.player_id, pl.name, pl.name_kana, pl.birth_date, pl.throws, pl.bats, sp.pool, sp.roster_class,
      sp.npb_team_code, sp.status, sp.position, sp.pitcher_role, sp.salary, sp.newcomer_type, sp.uniform_no, sp.note,
      (SELECT p.season_team_id FROM picks p WHERE p.season_id = sp.season_id AND p.season_player_id = sp.id AND p.voided = 0) AS drafted_by
    FROM season_players sp JOIN players pl ON pl.id = sp.player_id WHERE sp.season_id = ? ORDER BY sp.salary DESC, pl.name`).bind(season.id).all();
  return c.json(results);
});

app.get('/api/stats', async (c) => {
  const db = c.env.DB;
  const year = Number(c.req.query('year'));
  return edgeCached(c, 300, async () => {
    const { results } = await db.prepare('SELECT player_id, level, kind, team_code, data_json FROM player_stats WHERE year = ?').bind(year).all();
    return results.map((r) => ({ ...r, data: JSON.parse(r.data_json), data_json: undefined }));
  });
});

app.get('/api/sessions/:id/bids', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const { results: rounds } = await db.prepare('SELECT * FROM bid_rounds WHERE session_id = ? ORDER BY attempt').bind(id).all();
  for (const r of rounds) {
    if (r.status === 'open') {
      const { results } = await db.prepare('SELECT season_team_id FROM bids WHERE bid_round_id = ?').bind(r.id).all();
      r.submitted = results.map((x) => x.season_team_id); // 誰が入札済みかのみ公開
    } else {
      const { results } = await db.prepare(`SELECT b.season_team_id, b.season_player_id, b.result, pl.name AS player_name, sp.position, sp.npb_team_code
        FROM bids b JOIN season_players sp ON sp.id = b.season_player_id JOIN players pl ON pl.id = sp.player_id WHERE b.bid_round_id = ?`).bind(r.id).all();
      r.bids = results;
    }
  }
  return c.json({ rounds, needing: await teamsNeedingBid(db, id) });
});

// ===== 認証 =====
app.post('/api/login', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  let role, teamId = null;
  if (body.admin) {
    if (!c.env.ADMIN_PIN || String(body.pin) !== String(c.env.ADMIN_PIN)) return c.json({ error: '管理者PINが違います' }, 401);
    role = 'admin';
  } else {
    const team = await db.prepare('SELECT * FROM season_teams WHERE id = ?').bind(body.teamId).first();
    if (!team || !team.pin_hash) return c.json({ error: 'このチームはPINが未設定です。管理者に連絡してください' }, 401);
    if (team.pin_hash !== await pinHash(c.env, team.id, body.pin)) return c.json({ error: 'PINが違います' }, 401);
    role = 'team'; teamId = team.id;
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  const expires = now() + 60 * 24 * 3600 * 1000;
  await db.prepare('INSERT INTO auth_sessions (token_hash, role, season_team_id, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), role, teamId, iso(expires)).run();
  return c.json({ token, role, teamId });
});

// ===== スタメン・投手陣（各チームが指名した選手から組む） =====
const LINEUP_SLOTS = [...Array.from({ length: 9 }, (_, i) => `B${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `BE${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `SP${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `RP${i + 1}`), 'CL'];
const LINEUP_POS = ['捕', '一', '二', '三', '遊', '左', '中', '右', 'DH'];
const BENCH_POS = ['捕手', '内野', '外野', '代打'];
let lineupReady = false;
async function ensureLineupTable(db) {
  if (lineupReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS lineups (
    season_team_id INTEGER NOT NULL REFERENCES season_teams(id),
    slot TEXT NOT NULL,
    season_player_id INTEGER NOT NULL REFERENCES season_players(id),
    pos TEXT,
    PRIMARY KEY (season_team_id, slot)
  )`).run();
  lineupReady = true;
}

app.get('/api/lineups', async (c) => {
  const db = c.env.DB;
  await ensureLineupTable(db);
  const season = await currentSeason(db, c.req.query('season'));
  if (!season) return c.json([]);
  // 指名が取り消された選手は表示しない
  const { results } = await db.prepare(`SELECT l.season_team_id, l.slot, l.season_player_id, l.pos, pl.name AS player_name, sp.position
    FROM lineups l JOIN season_teams st ON st.id = l.season_team_id
    JOIN season_players sp ON sp.id = l.season_player_id JOIN players pl ON pl.id = sp.player_id
    WHERE st.season_id = ? AND EXISTS (SELECT 1 FROM picks p WHERE p.season_player_id = l.season_player_id AND p.season_team_id = l.season_team_id AND p.voided = 0)`).bind(season.id).all();
  return c.json(results);
});

app.put('/api/lineup', requireTeam, async (c) => {
  const db = c.env.DB;
  await ensureLineupTable(db);
  const a = c.get('auth');
  const items = (await c.req.json()).items;
  if (!Array.isArray(items)) throw new AppError('形式が正しくありません');
  const { results: mine } = await db.prepare(`SELECT sp.id, sp.position FROM picks p JOIN season_players sp ON sp.id = p.season_player_id
    WHERE p.season_team_id = ? AND p.voided = 0 AND p.season_player_id IS NOT NULL`).bind(a.season_team_id).all();
  const own = Object.fromEntries(mine.map((r) => [r.id, r.position]));
  const seenSlot = new Set(), seenPlayer = new Set(), seenPos = new Set();
  const stmts = [db.prepare('DELETE FROM lineups WHERE season_team_id = ?').bind(a.season_team_id)];
  for (const it of items) {
    if (!it.season_player_id) continue;
    const id = Number(it.season_player_id);
    if (!LINEUP_SLOTS.includes(it.slot)) throw new AppError(`枠が正しくありません: ${it.slot}`);
    if (seenSlot.has(it.slot)) throw new AppError('同じ枠が重複しています');
    if (!(id in own)) throw new AppError('自チームが指名した選手ではありません');
    if (seenPlayer.has(id)) throw new AppError('同じ選手を複数の枠に入れることはできません');
    const isP = own[id] === '投手';
    const isBench = it.slot.startsWith('BE');
    const isBat = it.slot.startsWith('B') && !isBench;
    if ((isBat || isBench) && isP) throw new AppError(isBench ? '投手はベンチ入りに入れられません' : '投手は打順に入れられません');
    if (!isBat && !isBench && !isP) throw new AppError('投手枠には投手を入れてください');
    let pos = null;
    if (isBat) {
      pos = it.pos || null; // 守備位置は未選択でも保存できる
      if (pos) {
        if (!LINEUP_POS.includes(pos)) throw new AppError(`守備位置が正しくありません: ${pos}`);
        if (seenPos.has(pos)) throw new AppError(`守備位置「${pos}」が重複しています`);
        seenPos.add(pos);
      }
    }
    if (isBench) {
      pos = it.pos || null; // ベンチ入りの役割（捕手・内野・外野・代打）。未選択でも保存できる
      if (pos && !BENCH_POS.includes(pos)) throw new AppError(`ベンチ入りの区分が正しくありません: ${pos}`);
    }
    seenSlot.add(it.slot); seenPlayer.add(id);
    stmts.push(db.prepare('INSERT INTO lineups (season_team_id, slot, season_player_id, pos) VALUES (?, ?, ?, ?)').bind(a.season_team_id, it.slot, id, pos));
  }
  await db.batch(stmts);
  return c.json({ ok: true });
});

app.get('/api/me', async (c) => {
  const a = await authOf(c);
  if (!a) return c.json({ role: null });
  if (a.role === 'team') {
    const t = await c.env.DB.prepare('SELECT id, name, auto_mode, discord_user_id FROM season_teams WHERE id = ?').bind(a.season_team_id).first();
    return c.json({ role: 'team', team: t });
  }
  return c.json({ role: a.role });
});

app.post('/api/logout', async (c) => {
  const h = c.req.header('Authorization') || '';
  if (h.startsWith('Bearer ')) await c.env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256(h.slice(7))).run();
  return c.json({ ok: true });
});

// ===== チーム操作 =====
app.post('/api/sessions/:id/pick', requireTeam, async (c) => {
  const a = c.get('auth');
  const { season_player_id } = await c.req.json();
  await manualPick(c.env.DB, Number(c.req.param('id')), a.season_team_id, Number(season_player_id), `team:${a.season_team_id}`, now());
  afterWrite(c);
  return c.json({ ok: true });
});

// 代理指名: 手番中の他チームについて、候補リストの最上位（指名可能な1人）だけを表示して指名する
app.get('/api/sessions/:id/proxy/:teamId', requireTeam, async (c) => {
  const a = c.get('auth');
  const target = Number(c.req.param('teamId'));
  if (target === a.season_team_id) throw new AppError('他のチームを選んでください');
  const r = await proxyCandidate(c.env.DB, Number(c.req.param('id')), target, a.season_team_id);
  return c.json({ state: r.state, candidate: r.candidate || null, deadline_at: r.deadline_at || null, current_team_id: r.currentTeamId ?? null, round: r.session?.current_round ?? null });
});
app.post('/api/sessions/:id/proxy-nominate', requireTeam, async (c) => {
  const a = c.get('auth');
  const { team_id, season_player_id } = await c.req.json();
  await proxyPick(c.env.DB, Number(c.req.param('id')), Number(team_id), Number(season_player_id), a.season_team_id, now());
  afterWrite(c);
  return c.json({ ok: true });
});

// ===== Webプッシュ通知（チームの端末の登録） =====
app.get('/api/push/key', async (c) => c.json({ publicKey: (await getVapid(c.env)).publicKey }));
app.post('/api/push/subscribe', requireTeam, async (c) => {
  const a = c.get('auth');
  const b = await c.req.json();
  const endpoint = String(b.endpoint || ''); const p256dh = String(b.keys?.p256dh || ''); const auth = String(b.keys?.auth || '');
  if (!endpointAllowed(endpoint)) throw new AppError('この端末の通知先には対応していません');
  let okKeys = false; try { okKeys = fromB64u(p256dh).length === 65 && fromB64u(auth).length === 16; } catch { okKeys = false; }
  if (!okKeys) throw new AppError('通知の登録情報が正しくありません');
  const db = c.env.DB;
  await db.prepare(`INSERT INTO push_subscriptions (season_team_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET season_team_id = excluded.season_team_id, p256dh = excluded.p256dh, auth = excluded.auth`).bind(a.season_team_id, endpoint, p256dh, auth).run();
  // 1チームあたり最大5端末（古いものから削除）
  await db.prepare(`DELETE FROM push_subscriptions WHERE season_team_id = ? AND id NOT IN (SELECT id FROM push_subscriptions WHERE season_team_id = ? ORDER BY id DESC LIMIT 5)`).bind(a.season_team_id, a.season_team_id).run();
  return c.json({ ok: true });
});
app.post('/api/push/unsubscribe', requireTeam, async (c) => {
  const a = c.get('auth');
  const { endpoint } = await c.req.json();
  await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND season_team_id = ?').bind(String(endpoint || ''), a.season_team_id).run();
  return c.json({ ok: true });
});
app.get('/api/push/mine', requireTeam, async (c) => {
  const a = c.get('auth');
  const { results } = await c.env.DB.prepare('SELECT endpoint FROM push_subscriptions WHERE season_team_id = ?').bind(a.season_team_id).all();
  return c.json({ endpoints: results.map((r) => r.endpoint) });
});
app.post('/api/push/test', requireTeam, async (c) => {
  const a = c.get('auth');
  const r = await sendPushToTeam(c.env, a.season_team_id, { title: 'KBS ドラフト', body: 'テスト通知です。この端末に届いています。', url: '/play', tag: 'test' });
  return c.json(r);
});

app.post('/api/sessions/:id/finish', requireTeam, async (c) => {
  const a = c.get('auth');
  await finishTeam(c.env.DB, Number(c.req.param('id')), a.season_team_id, 'self', `team:${a.season_team_id}`, now());
  afterWrite(c);
  return c.json({ ok: true });
});

app.get('/api/sessions/:id/queue', requireTeam, async (c) => {
  const a = c.get('auth');
  const { results } = await c.env.DB.prepare(`SELECT q.season_player_id, q.priority FROM queue_entries q
    WHERE q.session_id = ? AND q.season_team_id = ? ORDER BY q.priority`).bind(Number(c.req.param('id')), a.season_team_id).all();
  return c.json(results.map((r) => r.season_player_id));
});

app.put('/api/sessions/:id/queue', requireTeam, async (c) => {
  const a = c.get('auth');
  const db = c.env.DB;
  const sessionId = Number(c.req.param('id'));
  const session = await getSession(db, sessionId);
  const ids = (await c.req.json()).map(Number).slice(0, 300);
  const stmts = [db.prepare('DELETE FROM queue_entries WHERE session_id = ? AND season_team_id = ?').bind(sessionId, a.season_team_id)];
  ids.forEach((id, i) => stmts.push(db.prepare(`INSERT OR IGNORE INTO queue_entries (session_id, season_team_id, season_player_id, priority)
    SELECT ?, ?, sp.id, ? FROM season_players sp WHERE sp.id = ? AND sp.season_id = ? AND sp.pool = ?`)
    .bind(sessionId, a.season_team_id, i, id, session.season_id, session.pool)));
  await db.batch(stmts);
  return c.json({ ok: true });
});

app.get('/api/sessions/:id/mybid', requireTeam, async (c) => {
  const a = c.get('auth');
  const row = await c.env.DB.prepare(`SELECT b.season_player_id, br.attempt FROM bids b JOIN bid_rounds br ON br.id = b.bid_round_id
    WHERE br.session_id = ? AND br.status = 'open' AND b.season_team_id = ?`).bind(Number(c.req.param('id')), a.season_team_id).first();
  return c.json(row || null);
});

app.post('/api/sessions/:id/bid', requireTeam, async (c) => {
  const a = c.get('auth');
  const { season_player_id } = await c.req.json();
  await submitBid(c.env.DB, Number(c.req.param('id')), a.season_team_id, Number(season_player_id));
  return c.json({ ok: true });
});

app.put('/api/me/settings', requireTeam, async (c) => {
  const a = c.get('auth');
  const b = await c.req.json();
  const mode = b.auto_mode === 'pass' ? 'pass' : 'queue_then_pass';
  // Discord ID はここでは変えない（下の /api/me/discord で1件ずつ追加・削除する。古い画面からの上書きも防ぐ）
  await c.env.DB.prepare('UPDATE season_teams SET auto_mode = ? WHERE id = ?').bind(mode, a.season_team_id).run();
  return c.json({ ok: true });
});

// Discordのメンション先の追加・削除。チームの何人かが同時に操作しても、互いの登録を消さないよう1件ずつ反映する
const MAX_DISCORD_IDS = 10;
app.post('/api/me/discord', requireTeam, async (c) => {
  const a = c.get('auth');
  const b = await c.req.json();
  const db = c.env.DB;
  const row = await db.prepare('SELECT discord_user_id FROM season_teams WHERE id = ?').bind(a.season_team_id).first();
  let ids = parseDiscordIds(row?.discord_user_id);
  if (b.remove) ids = ids.filter((x) => x !== String(b.remove));
  if (b.add) {
    const added = parseDiscordIds(b.add);
    if (!added.length || added.some((x) => x.length < 15 || x.length > 21)) throw new AppError('Discord ユーザーIDは、17〜20桁ほどの数字です（ユーザー名ではありません）');
    ids = [...new Set([...ids, ...added])];
    if (ids.length > MAX_DISCORD_IDS) throw new AppError(`Discord IDは${MAX_DISCORD_IDS}人まで登録できます`);
  }
  await db.prepare('UPDATE season_teams SET discord_user_id = ? WHERE id = ?').bind(ids.join(',') || null, a.season_team_id).run();
  return c.json({ ids });
});

// ===== 管理者 =====
const admin = new Hono();
admin.use('*', requireAdmin);

const SESSION_DEFS = [
  { kind: 'redistribution_shihaka', seq: 1, label: '①再分配 支配下', pool: 'redistribution', roster_class: 'shihaka', bid: 1, cap: 1, limit: 1, max: 70 },
  { kind: 'redistribution_ikusei', seq: 2, label: '②再分配 育成', pool: 'redistribution', roster_class: 'ikusei', bid: 0, cap: 0, limit: 0, max: null },
  { kind: 'newcomer_shihaka', seq: 3, label: '③新加入 支配下', pool: 'newcomer', roster_class: 'shihaka', bid: 1, cap: 0, limit: 1, max: 70 },
  { kind: 'newcomer_ikusei', seq: 4, label: '④新加入 育成', pool: 'newcomer', roster_class: 'ikusei', bid: 0, cap: 0, limit: 0, max: null },
];

admin.post('/seasons', async (c) => {
  const db = c.env.DB;
  const b = await c.req.json();
  const year = Number(b.year);
  if (await db.prepare('SELECT 1 FROM seasons WHERE year = ?').bind(year).first()) throw new AppError('その年度は作成済みです');
  const prev = await db.prepare(`SELECT * FROM seasons WHERE status != 'rehearsal' ORDER BY year DESC LIMIT 1`).first();
  const r = await db.prepare(`INSERT INTO seasons (year, name, salary_cap, shihaka_limit, night_pause_enabled, night_pause_start, night_pause_end, reminder_before_min)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(year, b.name || `KBS再分配ドラフト${year}`,
    prev?.salary_cap ?? 430000, prev?.shihaka_limit ?? 70, prev?.night_pause_enabled ?? 1, prev?.night_pause_start ?? '00:00', prev?.night_pause_end ?? '06:00', prev?.reminder_before_min ?? 120).run();
  const seasonId = r.meta.last_row_id;
  const stmts = [];
  if (prev) {
    const { results } = await db.prepare('SELECT * FROM season_teams WHERE season_id = ? ORDER BY id').bind(prev.id).all();
    for (const t of results) stmts.push(db.prepare(`INSERT INTO season_teams (season_id, franchise_id, name, short_name, color, owner_name, discord_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(seasonId, t.franchise_id, t.name, t.short_name, t.color, t.owner_name, t.discord_user_id));
  } else {
    const n = Number(b.teamCount || 12);
    for (let i = 1; i <= n; i++) {
      await db.prepare('INSERT OR IGNORE INTO franchises (code) VALUES (?)').bind(`team${i}`).run();
      const f = await db.prepare('SELECT id FROM franchises WHERE code = ?').bind(`team${i}`).first();
      stmts.push(db.prepare('INSERT INTO season_teams (season_id, franchise_id, name, short_name) VALUES (?, ?, ?, ?)').bind(seasonId, f.id, `チーム${i}`, `T${i}`));
    }
  }
  for (const d of SESSION_DEFS) {
    stmts.push(db.prepare(`INSERT INTO draft_sessions (season_id, kind, seq, label, pool, roster_class, has_first_round_bid, cap_applies, counts_shihaka_limit, max_rounds)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(seasonId, d.kind, d.seq, d.label, d.pool, d.roster_class, d.bid, d.cap, d.limit, d.max));
  }
  await db.batch(stmts);
  await audit(db, 'admin', 'create_season', { year });
  return c.json({ id: seasonId });
});

// ===== リハーサル（本番をコピーした架空シーズン。通知は送らない） =====
admin.post('/rehearsal', async (c) => {
  const db = c.env.DB;
  const b = await c.req.json().catch(() => ({}));
  const pin = String(b.pin || '0000');
  if (!/^\d{4,8}$/.test(pin)) throw new AppError('PINは4〜8桁の数字にしてください');
  if (await db.prepare(`SELECT 1 FROM seasons WHERE status = 'rehearsal'`).first()) throw new AppError('リハーサル用シーズンが既にあります。先に削除してください');
  const base = await currentSeason(db);
  if (!base) throw new AppError('本番のシーズンがありません');
  const year = 9001;
  const r = await db.prepare(`INSERT INTO seasons (year, name, status, salary_cap, shihaka_limit, night_pause_enabled, night_pause_start, night_pause_end, reminder_before_min)
    VALUES (?, ?, 'rehearsal', ?, ?, 0, '00:00', '06:00', 0)`).bind(year, `【リハーサル】${base.name}`, base.salary_cap, base.shihaka_limit).run();
  const sid = r.meta.last_row_id;
  const { results: bt } = await db.prepare('SELECT * FROM season_teams WHERE season_id = ? ORDER BY id').bind(base.id).all();
  const teamIds = [];
  for (const t of bt) {
    const ins = await db.prepare(`INSERT INTO season_teams (season_id, franchise_id, name, short_name, color, owner_name, auto_mode) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(sid, t.franchise_id, t.name, t.short_name, t.color, t.owner_name, t.auto_mode).run();
    const id = ins.meta.last_row_id;
    teamIds.push(id);
    await db.prepare('UPDATE season_teams SET pin_hash = ? WHERE id = ?').bind(await pinHash(c.env, id, pin), id).run();
  }
  const sessionIds = [];
  for (const d of SESSION_DEFS) {
    const ins = await db.prepare(`INSERT INTO draft_sessions (season_id, kind, seq, label, pool, roster_class, has_first_round_bid, cap_applies, counts_shihaka_limit, max_rounds, time_limit_min)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`).bind(sid, d.kind, d.seq, d.label, d.pool, d.roster_class, d.bid, d.cap, d.limit, d.max).run();
    sessionIds.push(ins.meta.last_row_id);
  }
  const stmts = [];
  for (const sessionId of sessionIds) teamIds.forEach((tid, i) => stmts.push(db.prepare('INSERT INTO draft_orders (session_id, slot, season_team_id) VALUES (?, ?, ?)').bind(sessionId, i + 1, tid)));
  await db.batch(stmts);
  // 選手(指名状況は引き継がない)と成績をコピー
  await db.prepare(`INSERT INTO season_players (season_id, player_id, pool, roster_class, npb_team_code, status, position, pitcher_role, salary, newcomer_type, uniform_no, note)
    SELECT ?, player_id, pool, roster_class, npb_team_code, status, position, pitcher_role, salary, newcomer_type, uniform_no, note FROM season_players WHERE season_id = ?`).bind(sid, base.id).run();
  await db.prepare(`INSERT INTO player_stats (player_id, year, level, kind, team_code, data_json)
    SELECT player_id, ?, level, kind, team_code, data_json FROM player_stats WHERE year = ?`).bind(year, base.year).run();
  await audit(db, 'admin', 'create_rehearsal', { season_id: sid });
  return c.json({ id: sid, year, pin });
});

admin.delete('/rehearsal/:id', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const s = await db.prepare('SELECT * FROM seasons WHERE id = ?').bind(id).first();
  if (!s || s.status !== 'rehearsal') throw new AppError('リハーサル用シーズンではないため削除できません', 400);
  await ensureLineupTable(db);
  const T = '(SELECT id FROM season_teams WHERE season_id = ?)';
  const S = '(SELECT id FROM draft_sessions WHERE season_id = ?)';
  await db.batch([
    db.prepare(`DELETE FROM auth_sessions WHERE season_team_id IN ${T}`).bind(id),
    db.prepare(`DELETE FROM push_subscriptions WHERE season_team_id IN ${T}`).bind(id),
    db.prepare(`DELETE FROM lineups WHERE season_team_id IN ${T}`).bind(id),
    db.prepare(`DELETE FROM queue_entries WHERE session_id IN ${S}`).bind(id),
    db.prepare(`DELETE FROM team_session_states WHERE session_id IN ${S}`).bind(id),
    db.prepare(`DELETE FROM bids WHERE bid_round_id IN (SELECT id FROM bid_rounds WHERE session_id IN ${S})`).bind(id),
    db.prepare(`DELETE FROM bid_rounds WHERE session_id IN ${S}`).bind(id),
    db.prepare('DELETE FROM picks WHERE season_id = ?').bind(id),
    db.prepare(`DELETE FROM draft_orders WHERE session_id IN ${S}`).bind(id),
    db.prepare('DELETE FROM draft_sessions WHERE season_id = ?').bind(id),
    db.prepare('DELETE FROM season_players WHERE season_id = ?').bind(id),
    db.prepare('DELETE FROM player_stats WHERE year = ?').bind(s.year),
    db.prepare('DELETE FROM season_teams WHERE season_id = ?').bind(id),
    db.prepare('DELETE FROM seasons WHERE id = ?').bind(id),
  ]);
  await audit(db, 'admin', 'delete_rehearsal', { season_id: id });
  return c.json({ ok: true });
});

admin.put('/seasons/:id', async (c) => {
  const b = await c.req.json();
  const fields = ['name', 'status', 'salary_cap', 'shihaka_limit', 'night_pause_enabled', 'night_pause_start', 'night_pause_end', 'reminder_before_min'];
  const sets = [], vals = [];
  for (const f of fields) if (f in b) { sets.push(`${f} = ?`); vals.push(b[f]); }
  if (!sets.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE seasons SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, Number(c.req.param('id'))).run();
  await audit(c.env.DB, 'admin', 'update_season', b);
  return c.json({ ok: true });
});

admin.put('/teams/:id', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const b = await c.req.json();
  const fields = ['name', 'short_name', 'color', 'owner_name', 'discord_user_id', 'auto_mode'];
  const sets = [], vals = [];
  for (const f of fields) if (f in b) { sets.push(`${f} = ?`); vals.push(b[f] === '' ? null : b[f]); }
  if (b.pin) {
    if (!/^\d{4,8}$/.test(String(b.pin))) throw new AppError('PINは4〜8桁の数字にしてください');
    sets.push('pin_hash = ?'); vals.push(await pinHash(c.env, id, b.pin));
  }
  if (sets.length) await db.prepare(`UPDATE season_teams SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  if (b.pin) await db.prepare(`DELETE FROM auth_sessions WHERE role = 'team' AND season_team_id = ?`).bind(id).run();
  await audit(db, 'admin', 'update_team', { id, ...b, pin: b.pin ? '***' : undefined });
  return c.json({ ok: true });
});

admin.put('/sessions/:id', async (c) => {
  const b = await c.req.json();
  const fields = ['label', 'time_limit_min', 'queue_time_limit_min', 'max_rounds'];
  const sets = [], vals = [];
  for (const f of fields) if (f in b) { sets.push(`${f} = ?`); vals.push(b[f] === '' ? null : b[f]); }
  if (sets.length) await c.env.DB.prepare(`UPDATE draft_sessions SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, Number(c.req.param('id'))).run();
  await audit(c.env.DB, 'admin', 'update_session', b);
  return c.json({ ok: true });
});

admin.put('/sessions/:id/order', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const { teamIds, applyAll } = await c.req.json();
  const session = await getSession(db, id);
  const targets = applyAll
    ? (await db.prepare(`SELECT id FROM draft_sessions WHERE season_id = ? AND status = 'pending'`).bind(session.season_id).all()).results.map((r) => r.id)
    : [id];
  const stmts = [];
  for (const sid of targets) {
    stmts.push(db.prepare('DELETE FROM draft_orders WHERE session_id = ?').bind(sid));
    teamIds.forEach((t, i) => stmts.push(db.prepare('INSERT INTO draft_orders (session_id, slot, season_team_id) VALUES (?, ?, ?)').bind(sid, i + 1, Number(t))));
  }
  await db.batch(stmts);
  await audit(db, 'admin', 'set_order', { sessions: targets, teamIds });
  return c.json({ ok: true });
});

admin.post('/sessions/:id/start', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const session = await getSession(db, id);
  const order = await getBaseOrder(db, id);
  if (!order.length) throw new AppError('先に指名順を設定してください');
  if (session.status !== 'pending') throw new AppError('このセッションは開始済みです');
  const t = now();
  await queueNotification(db, { kind: 'session', dedupeKey: `start:${id}`, sendAfter: t, text: `【${session.label}】を開始します` });
  if (session.has_first_round_bid) {
    const b = await c.req.json().catch(() => ({}));
    await openBidRound(db, id, b.bidDeadline ? Date.parse(b.bidDeadline) : null, t);
  } else {
    await db.prepare(`UPDATE draft_sessions SET status = 'active', current_round = 1, current_pos = 0, current_team_id = NULL WHERE id = ?`).bind(id).run();
    await advance(db, id, t);
  }
  await audit(db, 'admin', 'start_session', { id });
  afterWrite(c);
  return c.json({ ok: true });
});

// 誤って開始したセッションを「未開始」に戻す（指名・入札が1件もないときだけ）
admin.post('/sessions/:id/unstart', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const session = await getSession(db, id);
  if (session.status === 'pending') throw new AppError('このセッションは未開始です');
  const picks = await db.prepare('SELECT COUNT(*) n FROM picks WHERE session_id = ?').bind(id).first();
  const bids = await db.prepare('SELECT COUNT(*) n FROM bids WHERE bid_round_id IN (SELECT id FROM bid_rounds WHERE session_id = ?)').bind(id).first();
  const force = (await c.req.json().catch(() => ({}))).force === true;
  if (picks.n || (bids.n && !force)) throw new AppError(picks.n ? '指名があるため戻せません' : '入札があるため戻せません（force:true で入札ごと削除）');
  await db.batch([
    db.prepare('DELETE FROM bids WHERE bid_round_id IN (SELECT id FROM bid_rounds WHERE session_id = ?)').bind(id),
    db.prepare('DELETE FROM bid_rounds WHERE session_id = ?').bind(id),
    db.prepare(`UPDATE draft_sessions SET status = 'pending', current_round = 1, current_pos = 0, current_team_id = NULL, turn_started_at = NULL, deadline_at = NULL WHERE id = ?`).bind(id),
  ]);
  await audit(db, 'admin', 'unstart_session', { id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/sessions/:id/pause', async (c) => {
  const db = c.env.DB;
  const s = await getSession(db, Number(c.req.param('id')));
  if (s.status !== 'active') throw new AppError('進行中ではありません');
  const remaining = s.deadline_at ? Math.max(0, Date.parse(s.deadline_at) - now()) : null;
  await db.prepare(`UPDATE draft_sessions SET status = 'paused', paused_remaining_ms = ?, deadline_at = NULL WHERE id = ?`).bind(remaining, s.id).run();
  await queueNotification(db, { kind: 'session', dedupeKey: `pause:${s.id}:${now()}`, sendAfter: now(), text: `【${s.label}】一時停止しました` });
  await audit(db, 'admin', 'pause', { id: s.id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/sessions/:id/resume', async (c) => {
  const db = c.env.DB;
  const s = await getSession(db, Number(c.req.param('id')));
  if (s.status !== 'paused') throw new AppError('一時停止中ではありません');
  const season = await getSeason(db, s.season_id);
  const t = now();
  const remainingMin = s.paused_remaining_ms != null ? Math.ceil(s.paused_remaining_ms / 60000) : s.time_limit_min;
  const deadline = computeDeadline(t, remainingMin, pauseOf(season));
  await db.prepare(`UPDATE draft_sessions SET status = 'active', deadline_at = ?, paused_remaining_ms = NULL WHERE id = ?`).bind(iso(deadline), s.id).run();
  await queueNotification(db, { kind: 'session', dedupeKey: `resume:${s.id}:${t}`, sendAfter: t, text: `【${s.label}】再開しました` });
  await audit(db, 'admin', 'resume', { id: s.id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/sessions/:id/extend', async (c) => {
  const db = c.env.DB;
  const s = await getSession(db, Number(c.req.param('id')));
  const { minutes } = await c.req.json();
  if (!s.deadline_at) throw new AppError('締切が設定されていません');
  const d = Date.parse(s.deadline_at) + Number(minutes) * 60000;
  await db.prepare('UPDATE draft_sessions SET deadline_at = ?, reminded_at = NULL WHERE id = ?').bind(iso(d), s.id).run();
  await audit(db, 'admin', 'extend', { id: s.id, minutes });
  return c.json({ ok: true });
});

admin.post('/sessions/:id/proxy-pick', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const s = await getSession(db, id);
  const { season_player_id } = await c.req.json();
  await manualPick(db, id, s.current_team_id, Number(season_player_id), 'admin', now());
  await audit(db, 'admin', 'proxy_pick', { id, team: s.current_team_id, season_player_id });
  afterWrite(c);
  return c.json({ ok: true });
});

// 管理者による代理入札（オーナーが入札できない時用）
admin.post('/sessions/:id/proxy-bid', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const { team_id, season_player_id } = await c.req.json();
  await submitBid(db, id, Number(team_id), Number(season_player_id));
  await audit(db, 'admin', 'proxy_bid', { id, team_id, season_player_id });
  return c.json({ ok: true });
});

admin.post('/sessions/:id/force-timeout', async (c) => {
  const db = c.env.DB;
  const s = await getSession(db, Number(c.req.param('id')));
  if (s.status !== 'active' || !s.current_team_id) throw new AppError('進行中の手番がありません');
  await handleTimeout(db, s, now());
  await audit(db, 'admin', 'force_timeout', { id: s.id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/sessions/:id/finish-team', async (c) => {
  const db = c.env.DB;
  const { team_id, undo } = await c.req.json();
  const id = Number(c.req.param('id'));
  if (undo) {
    await db.prepare('UPDATE team_session_states SET finished = 0, finished_reason = NULL WHERE session_id = ? AND season_team_id = ?').bind(id, Number(team_id)).run();
  } else {
    await finishTeam(db, id, Number(team_id), 'admin', 'admin', now());
  }
  await audit(db, 'admin', undo ? 'unfinish_team' : 'finish_team', { id, team_id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/sessions/:id/bids/open', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  const attempt = await openBidRound(c.env.DB, Number(c.req.param('id')), b.deadline ? Date.parse(b.deadline) : null, now());
  afterWrite(c);
  return c.json({ attempt });
});
admin.post('/sessions/:id/bids/close', async (c) => {
  const r = await closeBidRound(c.env.DB, Number(c.req.param('id')), now());
  await audit(c.env.DB, 'admin', 'close_bids', r);
  afterWrite(c);
  return c.json(r);
});
admin.post('/sessions/:id/bids/resolve', async (c) => {
  const { season_player_id, winner_team_id } = await c.req.json();
  await resolveContest(c.env.DB, Number(c.req.param('id')), Number(season_player_id), Number(winner_team_id), now());
  await audit(c.env.DB, 'admin', 'resolve_lottery', { season_player_id, winner_team_id });
  afterWrite(c);
  return c.json({ ok: true });
});

admin.post('/picks/:id/redo', async (c) => {
  const r = await voidAndRedo(c.env.DB, Number(c.req.param('id')), 'admin', now());
  afterWrite(c);
  return c.json({ ok: true, ...r });
});
admin.post('/picks/:id/void', async (c) => {
  await voidPick(c.env.DB, Number(c.req.param('id')), 'admin');
  return c.json({ ok: true });
});

// 指名の差し替え（誤指名の修正）。同じ巡目・同じチームで選手だけ入れ替える
admin.post('/picks/:id/replace', async (c) => {
  const db = c.env.DB;
  const pick = await db.prepare('SELECT * FROM picks WHERE id = ? AND voided = 0').bind(Number(c.req.param('id'))).first();
  if (!pick) throw new AppError('指名が見つかりません', 404);
  const { season_player_id } = await c.req.json();
  const p = season_player_id ? await getSeasonPlayer(db, pick.season_id, Number(season_player_id)) : null;
  if (season_player_id && (!p || p.drafted)) throw new AppError('その選手は指名できません');
  await db.batch([
    db.prepare('UPDATE picks SET voided = 1 WHERE id = ?').bind(pick.id),
    db.prepare(`INSERT INTO picks (season_id, session_id, round, pos, season_team_id, season_player_id, method, salary_at_pick, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, 'admin')`).bind(pick.season_id, pick.session_id, pick.round, pick.pos, pick.season_team_id, p ? p.id : null, p ? p.salary : 0),
  ]);
  await audit(db, 'admin', 'replace_pick', { old: pick, season_player_id });
  return c.json({ ok: true });
});

// 選手データ取込
admin.post('/import/players/preview', async (c) => {
  const { season_id, rows } = await c.req.json();
  return c.json(await previewPlayerImport(c.env.DB, Number(season_id), rows));
});
admin.post('/import/players/commit', async (c) => {
  const { season_id, rows } = await c.req.json();
  const r = await commitPlayerImport(c.env.DB, Number(season_id), rows);
  await audit(c.env.DB, 'admin', 'import_players', r);
  return c.json(r);
});
admin.post('/import/stats', async (c) => {
  const { season_id, year, rows } = await c.req.json();
  const r = await importStats(c.env.DB, Number(season_id), Number(year), rows);
  await audit(c.env.DB, 'admin', 'import_stats', r);
  return c.json(r);
});

admin.put('/season-players/:id', async (c) => {
  const b = await c.req.json();
  const fields = ['pool', 'roster_class', 'npb_team_code', 'status', 'position', 'pitcher_role', 'salary', 'newcomer_type', 'uniform_no', 'note'];
  const sets = [], vals = [];
  for (const f of fields) if (f in b) { sets.push(`${f} = ?`); vals.push(b[f] === '' ? null : b[f]); }
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  if (sets.length) await db.prepare(`UPDATE season_players SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run();
  if (b.name) await db.prepare('UPDATE players SET name = ? WHERE id = (SELECT player_id FROM season_players WHERE id = ?)').bind(b.name, id).run();
  await audit(db, 'admin', 'update_player', { id, ...b });
  return c.json({ ok: true });
});

// 状態の一括変更・削除（行: 名前,状態[,球団コード]  状態=現役/MLB/引退/その他/削除）
admin.post('/season-players/bulk', async (c) => {
  const db = c.env.DB;
  const { season_id, items, dry_run } = await c.req.json();
  const ST = { '現役': 'active', 'MLB': 'mlb', 'MLB移籍': 'mlb', '引退': 'retired', 'その他': 'other' };
  const { results } = await db.prepare(`SELECT sp.id, sp.npb_team_code, sp.status, pl.name FROM season_players sp
    JOIN players pl ON pl.id = sp.player_id WHERE sp.season_id = ?`).bind(Number(season_id)).all();
  const picked = new Set((await db.prepare('SELECT season_player_id FROM picks WHERE season_id = ? AND voided = 0').bind(Number(season_id)).all()).results.map((r) => r.season_player_id));
  const report = [], stmts = [];
  for (const it of items || []) {
    const n = normalizeName(it.name || '');
    let cands = results.filter((r) => normalizeName(r.name) === n);
    if (it.team) cands = cands.filter((r) => r.npb_team_code === it.team);
    if (cands.length !== 1) { report.push({ ...it, result: cands.length ? '同名が複数（球団コードを指定）' : '見つかりません', ok: false }); continue; }
    const t = cands[0];
    if (it.action === '削除') {
      if (picked.has(t.id)) { report.push({ ...it, result: '指名済みのため削除できません', ok: false }); continue; }
      stmts.push(db.prepare('DELETE FROM queue_entries WHERE season_player_id = ?').bind(t.id), db.prepare('DELETE FROM season_players WHERE id = ?').bind(t.id));
      report.push({ ...it, result: `削除（${t.name}/${t.npb_team_code}）`, ok: true });
    } else if (ST[it.action]) {
      stmts.push(db.prepare('UPDATE season_players SET status = ? WHERE id = ?').bind(ST[it.action], t.id));
      report.push({ ...it, result: `${t.name}/${t.npb_team_code}: ${t.status} → ${ST[it.action]}`, ok: true });
    } else report.push({ ...it, result: '状態が不明です', ok: false });
  }
  if (!dry_run) {
    for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
    await audit(db, 'admin', 'bulk_player_status', { n: stmts.length });
  }
  return c.json({ dry_run: !!dry_run, report });
});

admin.delete('/season-players/:id', async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const used = await db.prepare('SELECT 1 FROM picks WHERE season_player_id = ? AND voided = 0').bind(id).first();
  if (used) throw new AppError('指名済みの選手は削除できません');
  await db.batch([
    db.prepare('DELETE FROM queue_entries WHERE season_player_id = ?').bind(id),
    db.prepare('DELETE FROM season_players WHERE id = ?').bind(id),
  ]);
  await audit(db, 'admin', 'delete_player', { id });
  return c.json({ ok: true });
});

admin.get('/logs', async (c) => {
  const db = c.env.DB;
  const { results: audits } = await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();
  const { results: notifications } = await db.prepare('SELECT * FROM notification_logs ORDER BY id DESC LIMIT 200').all();
  return c.json({ audits, notifications });
});

admin.post('/test-notification', async (c) => {
  await queueNotification(c.env.DB, { kind: 'test', dedupeKey: `test:${now()}`, sendAfter: now(), text: 'KBS再分配ドラフト：通知テストです' });
  const sent = await flushNotifications(c.env);
  return c.json({ sent, configured: !!c.env.DISCORD_WEBHOOK_URL });
});

// 稼働状況（Cronの最終実行・未送信の通知）
admin.get('/health', async (c) => c.json(await getHealth(c.env.DB, now())));

// バックアップ（全データJSON）
admin.get('/backup', async (c) => {
  const db = c.env.DB;
  const tables = ['seasons', 'franchises', 'season_teams', 'players', 'season_players', 'draft_sessions', 'draft_orders', 'bid_rounds', 'bids', 'picks', 'team_session_states', 'queue_entries', 'audit_logs'];
  const out = {};
  for (const t of tables) {
    const { results } = await db.prepare(`SELECT * FROM ${t}`).all();
    if (t === 'season_teams') results.forEach((r) => { delete r.pin_hash; });
    out[t] = results;
  }
  return c.json(out);
});

app.route('/api/admin', admin);

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const t = Date.now();
      try { await ensureNotificationIndexes(env.DB); } catch (e) { console.error('index ensure error', e); }
      // 前回の実行から間が空いていたら（進行中のセッションがあるときだけ）Discordに知らせる
      try {
        const prev = await lastHeartbeat(env.DB);
        if (prev && t - prev.at >= CRON_STALE_MS) {
          const run = await env.DB.prepare(`SELECT COUNT(*) AS c FROM draft_sessions ds JOIN seasons s ON s.id = ds.season_id WHERE ds.status IN ('active','bidding') AND s.status != 'rehearsal'`).first();
          if (run.c > 0) {
            await queueNotification(env.DB, { kind: 'ops', dedupeKey: `cronlag:${t}`, sendAfter: t,
              text: `⚠ 自動処理が約${Math.round((t - prev.at) / 60000)}分止まっていました。その間の時間切れ処理・通知が遅れた可能性があります（現在は復旧済み）` });
          }
        }
      } catch (e) { console.error('heartbeat check error', e); }
      let ok = true; let error = null;
      try { await processTimeouts(env.DB, t); } catch (e) { ok = false; error = `timeouts: ${String(e && e.message || e).slice(0, 160)}`; console.error(e); }
      try { await flushNotifications(env, t); } catch (e) { ok = false; error = `notify: ${String(e && e.message || e).slice(0, 160)}`; console.error(e); }
      try { await pushPending(env, t); } catch (e) { console.error('push error', e); }
      try { await saveHeartbeat(env.DB, t, ok, error); } catch (e) { console.error('heartbeat save error', e); }
    })());
  },
};
