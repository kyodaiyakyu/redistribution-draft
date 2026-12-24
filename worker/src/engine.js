// ドラフト進行エンジン（D1を操作）
import {
  findNextTurn, computeDeadline, decideAutoAction, validateManualPick, tallyBids, nextActiveTime, isInPause, activeMs,
} from './logic.js';
import { queueNotification } from './notify.js';

export const iso = (ms) => new Date(ms).toISOString();

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function pauseOf(season) {
  return { enabled: !!season.night_pause_enabled, start: season.night_pause_start, end: season.night_pause_end };
}

export async function getSession(db, sessionId) {
  const s = await db.prepare('SELECT * FROM draft_sessions WHERE id = ?').bind(sessionId).first();
  if (!s) throw new AppError('セッションが見つかりません', 404);
  return s;
}

export async function getSeason(db, seasonId) {
  return db.prepare('SELECT * FROM seasons WHERE id = ?').bind(seasonId).first();
}

export async function getBaseOrder(db, sessionId) {
  const { results } = await db.prepare('SELECT season_team_id FROM draft_orders WHERE session_id = ? ORDER BY slot').bind(sessionId).all();
  return results.map((r) => r.season_team_id);
}

export async function getFinished(db, sessionId) {
  const { results } = await db.prepare('SELECT season_team_id FROM team_session_states WHERE session_id = ? AND finished = 1').bind(sessionId).all();
  return new Set(results.map((r) => r.season_team_id));
}

async function getPickedMap(db, sessionId) {
  const { results } = await db.prepare('SELECT round, season_team_id FROM picks WHERE session_id = ? AND voided = 0').bind(sessionId).all();
  const set = new Set(results.map((r) => `${r.round}:${r.season_team_id}`));
  return (round, teamId) => set.has(`${round}:${teamId}`);
}

/** チームの支配下人数（70人枠対象セッションの合計）と年俸使用額（キャップ対象セッションの合計） */
export async function getTeamStats(db, seasonId, teamId) {
  const row = await db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN ds.counts_shihaka_limit = 1 AND p.season_player_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS shihakaCount,
      COALESCE(SUM(CASE WHEN ds.roster_class = 'ikusei' AND p.season_player_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS ikuseiCount,
      COALESCE(SUM(CASE WHEN ds.cap_applies = 1 THEN p.salary_at_pick ELSE 0 END), 0) AS salaryUsed
    FROM picks p JOIN draft_sessions ds ON ds.id = p.session_id
    WHERE p.season_id = ? AND p.season_team_id = ? AND p.voided = 0`).bind(seasonId, teamId).first();
  return { shihakaCount: row.shihakaCount, ikuseiCount: row.ikuseiCount, salaryUsed: row.salaryUsed };
}

/** 全チームの人数・年俸と pickVersion を1回の走査で求める（/api/state 用。被覆インデックス idx_picks_agg を使う） */
export async function getSeasonAggregates(db, seasonId, sessions, teams) {
  const { results } = await db.prepare(`
    SELECT season_team_id AS t, session_id AS s, COUNT(*) AS n, SUM(season_player_id IS NOT NULL) AS np,
      COALESCE(SUM(salary_at_pick), 0) AS sal, MAX(id) AS m, COALESCE(SUM(season_player_id), 0) AS sp
    FROM picks WHERE season_id = ? AND voided = 0 GROUP BY season_team_id, session_id`).bind(seasonId).all();
  const bySession = new Map(sessions.map((x) => [x.id, x]));
  const stats = {};
  for (const t of teams) stats[t.id] = { shihakaCount: 0, ikuseiCount: 0, salaryUsed: 0 };
  let n = 0, m = 0, sp = 0;
  for (const r of results) {
    n += r.n; m = Math.max(m, r.m); sp += r.sp;
    const ds = bySession.get(r.s); const st = stats[r.t];
    if (!ds || !st) continue;
    if (ds.counts_shihaka_limit === 1) st.shihakaCount += r.np;
    if (ds.roster_class === 'ikusei') st.ikuseiCount += r.np;
    if (ds.cap_applies === 1) st.salaryUsed += r.sal;
  }
  return { stats, pickVersion: `${n}:${m}:${sp}` };
}

function rulesOf(session, season, team) {
  return {
    pool: session.pool,
    roster_class: session.roster_class,
    countsLimit: !!session.counts_shihaka_limit,
    limit: season.shihaka_limit,
    capApplies: !!session.cap_applies,
    cap: season.salary_cap,
    autoMode: team?.auto_mode || 'queue_then_pass',
  };
}

export async function getSeasonPlayer(db, seasonId, spId) {
  return db.prepare(`
    SELECT sp.*, pl.name,
      EXISTS(SELECT 1 FROM picks p WHERE p.season_id = sp.season_id AND p.season_player_id = sp.id AND p.voided = 0) AS drafted
    FROM season_players sp JOIN players pl ON pl.id = sp.player_id
    WHERE sp.season_id = ? AND sp.id = ?`).bind(seasonId, spId).first();
}

async function getQueueWithStatus(db, session, teamId) {
  const { results } = await db.prepare(`
    SELECT q.season_player_id, sp.salary,
      EXISTS(SELECT 1 FROM picks p WHERE p.season_id = ? AND p.season_player_id = q.season_player_id AND p.voided = 0) AS drafted
    FROM queue_entries q JOIN season_players sp ON sp.id = q.season_player_id
    WHERE q.session_id = ? AND q.season_team_id = ?
    ORDER BY q.priority`).bind(session.season_id, session.id, teamId).all();
  return results.map((r) => ({ ...r, drafted: !!r.drafted }));
}

async function teamName(db, teamId) {
  const t = await db.prepare('SELECT name, discord_user_id FROM season_teams WHERE id = ?').bind(teamId).first();
  return t || { name: `チーム${teamId}` };
}

function fmtJst(ms) {
  const d = new Date(ms + 9 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** 手番を開始する（締切計算と通知） */
async function startTurn(db, session, season, turn, nowMs) {
  const queue = await getQueueWithStatus(db, session, turn.teamId);
  const hasQueue = queue.some((q) => !q.drafted);
  const limit = hasQueue && session.queue_time_limit_min ? session.queue_time_limit_min : session.time_limit_min;
  const pause = pauseOf(season);
  const deadline = computeDeadline(nowMs, limit, pause);
  const res = await db.prepare(`
    UPDATE draft_sessions SET current_round = ?, current_pos = ?, current_team_id = ?,
      turn_started_at = ?, deadline_at = ?, reminded_at = NULL, status = 'active'
    WHERE id = ?`).bind(turn.round, turn.pos, turn.teamId, iso(nowMs), iso(deadline), session.id).run();
  const t = await teamName(db, turn.teamId);
  await queueNotification(db, {
    kind: 'turn',
    dedupeKey: `turn:${session.id}:${turn.round}:${turn.teamId}`,
    sendAfter: nowMs, // 進行停止中でも、手番が回った時点ですぐ通知する
    teamId: turn.teamId,
    text: `【${session.label}】${turn.round}巡目 ${t.name} の手番です（締切 ${fmtJst(deadline)}）${isInPause(nowMs, pause) ? '※進行停止中のため、時間は再開後から進みます' : ''}`,
  });
  return res;
}

/** 次の手番へ進める。セッション終了なら completed にする */
export async function advance(db, sessionId, nowMs) {
  const session = await getSession(db, sessionId);
  const season = await getSeason(db, session.season_id);
  const base = await getBaseOrder(db, sessionId);
  const finished = await getFinished(db, sessionId);
  const picked = await getPickedMap(db, sessionId);
  const startRound = session.has_first_round_bid ? Math.max(2, session.current_round) : session.current_round;
  const from = session.has_first_round_bid && session.current_round < 2
    ? { round: 2, pos: -1 }
    : { round: startRound, pos: session.current_team_id ? session.current_pos : -1 };
  let turn = findNextTurn(session, base, from, finished, picked);
  // 支配下枠が満員のチームは自動でパス＋終了して次へ
  while (turn && session.counts_shihaka_limit) {
    const stats = await getTeamStats(db, session.season_id, turn.teamId);
    if (stats.shihakaCount < season.shihaka_limit) break;
    await db.prepare(`INSERT INTO picks (season_id, session_id, round, pos, season_team_id, season_player_id, method, created_by)
      VALUES (?, ?, ?, ?, ?, NULL, 'pass_limit', 'system')`).bind(session.season_id, sessionId, turn.round, turn.pos, turn.teamId).run();
    await setFinished(db, sessionId, turn.teamId, 'limit70');
    finished.add(turn.teamId);
    turn = findNextTurn(session, base, turn, finished, picked);
  }
  if (!turn) {
    await db.prepare(`UPDATE draft_sessions SET status = 'completed', current_team_id = NULL, deadline_at = NULL WHERE id = ?`).bind(sessionId).run();
    await queueNotification(db, { kind: 'session', dedupeKey: `done:${sessionId}`, sendAfter: nowMs, text: `【${session.label}】全指名が終了しました` });
    return null;
  }
  await startTurn(db, session, season, turn, nowMs);
  return turn;
}

/** 指名（またはパス）を記録して次へ進める。手番の確認込み */
async function recordTurnPick(db, session, teamId, spId, salary, method, actor, nowMs) {
  if (session.status !== 'active') throw new AppError('現在は指名できません（進行中ではありません）');
  if (session.current_team_id !== teamId) throw new AppError('あなたの手番ではありません', 409);
  try {
    await db.batch([
      db.prepare(`INSERT INTO picks (season_id, session_id, round, pos, season_team_id, season_player_id, method, salary_at_pick, created_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(session.season_id, session.id, session.current_round, session.current_pos, teamId, spId, method, salary || 0, actor),
      db.prepare(`DELETE FROM queue_entries WHERE season_player_id = ? AND ? IS NOT NULL`).bind(spId, spId),
    ]);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new AppError('既に指名済みの選手か、この巡目は指名済みです', 409);
    throw e;
  }
}

export async function setFinished(db, sessionId, teamId, reason) {
  await db.prepare(`INSERT INTO team_session_states (session_id, season_team_id, finished, finished_reason) VALUES (?, ?, 1, ?)
    ON CONFLICT(session_id, season_team_id) DO UPDATE SET finished = 1, finished_reason = excluded.finished_reason`)
    .bind(sessionId, teamId, reason).run();
}

/** 手動指名 */
export async function manualPick(db, sessionId, teamId, spId, actor, nowMs) {
  const session = await getSession(db, sessionId);
  const season = await getSeason(db, session.season_id);
  const team = await db.prepare('SELECT * FROM season_teams WHERE id = ?').bind(teamId).first();
  const player = await getSeasonPlayer(db, session.season_id, spId);
  const stats = await getTeamStats(db, session.season_id, teamId);
  const err = validateManualPick(player && { ...player, drafted: !!player.drafted }, stats, rulesOf(session, season, team));
  if (err) throw new AppError(err);
  await recordTurnPick(db, session, teamId, spId, player.salary, actor === 'admin' ? 'admin' : 'manual', actor, nowMs);
  const t = await teamName(db, teamId);
  await queueNotification(db, {
    kind: 'pick', dedupeKey: `pick:${session.id}:${session.current_round}:${teamId}`, sendAfter: nowMs,
    text: `【${session.label}】${session.current_round}巡目 ${t.name}：${player.name}（${player.position || ''}）`,
  });
  return advance(db, sessionId, nowMs);
}

/**
 * 代理指名の候補: 手番中のチームの候補リストから、指名可能な最上位の1人だけを返す
 * （候補リストの中身は、手番中のこの1人以外は見せない）
 */
async function assertTeamsInSession(db, session, ...teamIds) {
  for (const id of teamIds) {
    const t = await db.prepare('SELECT season_id FROM season_teams WHERE id = ?').bind(id).first();
    if (!t || t.season_id !== session.season_id) throw new AppError('このセッションのチームではありません');
  }
}

export async function proxyCandidate(db, sessionId, teamId, actorTeamId) {
  const session = await getSession(db, sessionId);
  await assertTeamsInSession(db, session, teamId, ...(actorTeamId ? [actorTeamId] : []));
  if (session.status === 'bidding') return { state: 'bidding' };
  if (session.status !== 'active') return { state: 'inactive' };
  if (session.current_team_id !== teamId) return { state: 'not_turn', currentTeamId: session.current_team_id };
  const season = await getSeason(db, session.season_id);
  const team = await db.prepare('SELECT * FROM season_teams WHERE id = ?').bind(teamId).first();
  const stats = await getTeamStats(db, session.season_id, teamId);
  const queue = await getQueueWithStatus(db, session, teamId);
  // 本人の「自動指名」設定に関わらず、候補リストを上から見る
  const d = decideAutoAction(queue, stats, rulesOf(session, season, { ...team, auto_mode: 'queue_then_pass' }));
  if (d.action === 'pass_limit') return { state: 'limit', session, deadline_at: session.deadline_at };
  if (d.action !== 'pick') return { state: 'empty', session, deadline_at: session.deadline_at, queueSize: queue.length };
  const p = await db.prepare(`SELECT sp.id, pl.name, sp.position, sp.salary, sp.npb_team_code, sp.pitcher_role
    FROM season_players sp JOIN players pl ON pl.id = sp.player_id WHERE sp.id = ?`).bind(d.season_player_id).first();
  return { state: 'ready', session, candidate: p, deadline_at: session.deadline_at };
}

/** 代理指名の実行（サーバーが候補を再計算し、画面に出ていた選手と一致したときだけ指名する） */
export async function proxyPick(db, sessionId, targetTeamId, spId, actorTeamId, nowMs) {
  if (targetTeamId === actorTeamId) throw new AppError('自分のチームは、通常の指名で選んでください');
  const c = await proxyCandidate(db, sessionId, targetTeamId, actorTeamId);
  if (c.state === 'bidding') throw new AppError('1位入札中は代理指名できません');
  if (c.state !== 'ready') throw new AppError('そのチームは今、代理指名できる状態ではありません（手番が変わった可能性があります）', 409);
  if (c.candidate.id !== spId) throw new AppError('候補が変わりました。画面を更新してやり直してください', 409);
  const session = c.session;
  await recordTurnPick(db, session, targetTeamId, c.candidate.id, c.candidate.salary, 'manual', `proxy:${actorTeamId}>${targetTeamId}`, nowMs);
  const t = await teamName(db, targetTeamId);
  const a = await teamName(db, actorTeamId);
  await queueNotification(db, {
    kind: 'pick', dedupeKey: `pick:${session.id}:${session.current_round}:${targetTeamId}`, sendAfter: nowMs,
    text: `【${session.label}】${session.current_round}巡目 ${t.name}：${c.candidate.name}（${c.candidate.position || ''}）※${a.name}が代理指名`,
  });
  await db.prepare('INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)').bind(`team:${actorTeamId}`, 'proxy_nominate', JSON.stringify({ sessionId, targetTeamId, spId })).run();
  return advance(db, sessionId, nowMs);
}

/** 選択終了（自分の手番でなくても可。手番中ならパスして次へ） */
export async function finishTeam(db, sessionId, teamId, reason, actor, nowMs) {
  const session = await getSession(db, sessionId);
  await setFinished(db, sessionId, teamId, reason);
  const t = await teamName(db, teamId);
  await queueNotification(db, { kind: 'finish', dedupeKey: `fin:${sessionId}:${teamId}`, sendAfter: nowMs, text: `【${session.label}】${t.name} が選択終了しました` });
  if (session.status === 'active' && session.current_team_id === teamId) {
    return advance(db, sessionId, nowMs);
  }
  return null;
}

/** 時間切れ処理（1セッション分） */
export async function handleTimeout(db, session, nowMs) {
  const season = await getSeason(db, session.season_id);
  const teamId = session.current_team_id;
  const team = await db.prepare('SELECT * FROM season_teams WHERE id = ?').bind(teamId).first();
  const stats = await getTeamStats(db, session.season_id, teamId);
  const queue = await getQueueWithStatus(db, session, teamId);
  const decision = decideAutoAction(queue, stats, rulesOf(session, season, team));
  const t = await teamName(db, teamId);
  if (decision.action === 'pick') {
    const p = await getSeasonPlayer(db, session.season_id, decision.season_player_id);
    await recordTurnPick(db, session, teamId, p.id, p.salary, 'auto_queue', 'system', nowMs);
    await queueNotification(db, {
      kind: 'auto', dedupeKey: `auto:${session.id}:${session.current_round}:${teamId}`, sendAfter: nowMs,
      text: `【${session.label}】時間切れのため ${t.name} が候補リストから ${p.name} を指名しました`,
    });
  } else {
    await recordTurnPick(db, session, teamId, null, 0, decision.action === 'pass_limit' ? 'pass_limit' : 'pass_timeout', 'system', nowMs);
    if (decision.action === 'pass_limit') await setFinished(db, session.id, teamId, 'limit70');
    await queueNotification(db, {
      kind: 'auto', dedupeKey: `auto:${session.id}:${session.current_round}:${teamId}`, sendAfter: nowMs,
      text: decision.action === 'pass_limit'
        ? `【${session.label}】${t.name} は支配下${season.shihaka_limit}人に達したため支配下指名を終了しました`
        : `【${session.label}】時間切れのため ${t.name} はパスしました`,
    });
  }
  return advance(db, session.id, nowMs);
}

/** Cron: 全セッションの締切チェックとリマインド */
export async function processTimeouts(db, nowMs) {
  const { results } = await db.prepare(`
    SELECT ds.* FROM draft_sessions ds JOIN seasons s ON s.id = ds.season_id
    WHERE ds.status = 'active' AND ds.deadline_at IS NOT NULL`).all();
  const out = [];
  for (const s of results) {
    const season = await getSeason(db, s.season_id);
    const deadline = Date.parse(s.deadline_at);
    if (deadline <= nowMs) {
      try { out.push(await handleTimeout(db, s, nowMs)); } catch (e) { console.error('timeout error', e); }
    } else {
      // メンション付きの締切前リマインドは「残り時間が半分」「残り1時間」「残り30分」（手番の開始時の通知とは別）。
      // 半分は進行停止を除いた時間で数える。半分が1時間か30分とほぼ同じ手番では、そちらの通知だけにする。
      // reminded_at には送信済みの段階('half' / '60' / '30')をカンマ区切りで入れる。1時間・30分は、制限時間がその段階以下の手番では送らない
      const start = Date.parse(s.turn_started_at || s.deadline_at);
      const total = deadline - start;
      const remain = deadline - nowMs;
      const sent = s.reminded_at ? String(s.reminded_at).split(',') : [];
      const fixed = sent.filter((x) => x !== 'half'); // 旧形式(送信時刻)が入っている手番は60分の段階を送信済みとみなす
      let stage = remain <= 30 * 60000 && !fixed.includes('30') && total > 30 * 60000 ? '30'
        : remain > 30 * 60000 && remain <= 60 * 60000 && !fixed.length && total > 60 * 60000 ? '60' : '';
      if (!stage && !sent.includes('half')) {
        const pause = pauseOf(season);
        const half = activeMs(start, deadline, pause) / 2;
        const sameAsFixed = [30, 60].some((m) => Math.abs(half - m * 60000) <= 2 * 60000 && total > m * 60000);
        if (!sameAsFixed && half > 0 && activeMs(nowMs, deadline, pause) <= half) stage = 'half';
      }
      if (!stage) continue;
      const t = await teamName(db, s.current_team_id);
      await db.prepare('UPDATE draft_sessions SET reminded_at = ? WHERE id = ?').bind([...sent, stage].join(','), s.id).run();
      const what = { half: '残り時間が半分になりました', 60: '締切まで残り1時間です', 30: '締切まで残り30分です' }[stage];
      await queueNotification(db, {
        kind: 'remind', dedupeKey: `remind:${s.id}:${s.current_round}:${s.current_team_id}:${stage}`,
        sendAfter: nowMs, teamId: s.current_team_id,
        text: `【${s.label}】${t.name} の${what}（締切 ${fmtJst(deadline)}）`,
      });
    }
  }
  return out;
}

// ===== 1位入札 =====

export async function openBidRound(db, sessionId, deadlineMs, nowMs) {
  const session = await getSession(db, sessionId);
  if (!session.has_first_round_bid) throw new AppError('このセッションは1位入札がありません');
  const last = await db.prepare('SELECT * FROM bid_rounds WHERE session_id = ? ORDER BY attempt DESC LIMIT 1').bind(sessionId).first();
  if (last && last.status !== 'resolved') throw new AppError('前回の入札がまだ確定していません');
  const attempt = last ? last.attempt + 1 : 1;
  await db.batch([
    db.prepare('INSERT INTO bid_rounds (session_id, attempt, status, deadline_at) VALUES (?, ?, ?, ?)').bind(sessionId, attempt, 'open', deadlineMs ? iso(deadlineMs) : null),
    db.prepare(`UPDATE draft_sessions SET status = 'bidding', current_round = 1 WHERE id = ?`).bind(sessionId),
  ]);
  await queueNotification(db, {
    kind: 'bid', dedupeKey: `bidopen:${sessionId}:${attempt}`, sendAfter: nowMs,
    text: `【${session.label}】${attempt === 1 ? '1位' : `外れ1位（${attempt - 1}回目）`}入札を開始しました${deadlineMs ? `（締切 ${fmtJst(deadlineMs)}）` : ''}`,
  });
  return attempt;
}

/** 入札対象のチーム（1巡目が未確定のチーム） */
export async function teamsNeedingBid(db, sessionId) {
  const base = await getBaseOrder(db, sessionId);
  const { results } = await db.prepare('SELECT season_team_id FROM picks WHERE session_id = ? AND round = 1 AND voided = 0').bind(sessionId).all();
  const done = new Set(results.map((r) => r.season_team_id));
  return base.filter((t) => !done.has(t));
}

export async function submitBid(db, sessionId, teamId, spId) {
  const session = await getSession(db, sessionId);
  const round = await db.prepare(`SELECT * FROM bid_rounds WHERE session_id = ? AND status = 'open' ORDER BY attempt DESC LIMIT 1`).bind(sessionId).first();
  if (!round) throw new AppError('現在入札は受け付けていません');
  const need = await teamsNeedingBid(db, sessionId);
  if (!need.includes(teamId)) throw new AppError('1巡目は確定済みです');
  const player = await getSeasonPlayer(db, session.season_id, spId);
  const season = await getSeason(db, session.season_id);
  const team = await db.prepare('SELECT * FROM season_teams WHERE id = ?').bind(teamId).first();
  const stats = await getTeamStats(db, session.season_id, teamId);
  const err = validateManualPick(player && { ...player, drafted: !!player.drafted }, stats, rulesOf(session, season, team));
  if (err) throw new AppError(err);
  // 過去の入札で他チームが獲得した選手には入札不可（drafted で判定済み）
  await db.prepare(`INSERT INTO bids (bid_round_id, season_team_id, season_player_id) VALUES (?, ?, ?)
    ON CONFLICT(bid_round_id, season_team_id) DO UPDATE SET season_player_id = excluded.season_player_id, created_at = datetime('now')`)
    .bind(round.id, teamId, spId).run();
}

/** 入札締切：単独入札を確定し、競合を返す */
export async function closeBidRound(db, sessionId, nowMs) {
  const session = await getSession(db, sessionId);
  const round = await db.prepare(`SELECT * FROM bid_rounds WHERE session_id = ? AND status = 'open' ORDER BY attempt DESC LIMIT 1`).bind(sessionId).first();
  if (!round) throw new AppError('締切対象の入札がありません');
  const { results: bids } = await db.prepare('SELECT * FROM bids WHERE bid_round_id = ?').bind(round.id).all();
  const { decided, contested } = tallyBids(bids);
  const stmts = [db.prepare(`UPDATE bid_rounds SET status = 'closed' WHERE id = ?`).bind(round.id)];
  for (const d of decided) {
    const p = await getSeasonPlayer(db, session.season_id, d.playerId);
    stmts.push(db.prepare(`INSERT INTO picks (season_id, session_id, round, pos, season_team_id, season_player_id, method, salary_at_pick, created_by)
      VALUES (?, ?, 1, 0, ?, ?, 'bid', ?, 'system')`).bind(session.season_id, sessionId, d.teamId, d.playerId, p.salary || 0));
    stmts.push(db.prepare(`UPDATE bids SET result = 'won' WHERE bid_round_id = ? AND season_team_id = ?`).bind(round.id, d.teamId));
  }
  await db.batch(stmts);
  if (contested.length === 0) await maybeFinishBidRound(db, sessionId, round.id, nowMs);
  const lines = [];
  for (const d of decided) lines.push(`${(await teamName(db, d.teamId)).name}：${(await getSeasonPlayer(db, session.season_id, d.playerId)).name}（単独）`);
  for (const c of contested) {
    const names = [];
    for (const t of c.teamIds) names.push((await teamName(db, t)).name);
    lines.push(`${(await getSeasonPlayer(db, session.season_id, c.playerId)).name}：${names.join('・')} が競合（抽選）`);
  }
  await queueNotification(db, { kind: 'bid', dedupeKey: `bidclose:${sessionId}:${round.attempt}`, sendAfter: nowMs, text: `【${session.label}】入札結果\n${lines.join('\n')}` });
  return { decided, contested };
}

/** 抽選結果の入力 */
export async function resolveContest(db, sessionId, spId, winnerTeamId, nowMs) {
  const session = await getSession(db, sessionId);
  const round = await db.prepare(`SELECT * FROM bid_rounds WHERE session_id = ? AND status = 'closed' ORDER BY attempt DESC LIMIT 1`).bind(sessionId).first();
  if (!round) throw new AppError('抽選待ちの入札がありません');
  const { results } = await db.prepare(`SELECT * FROM bids WHERE bid_round_id = ? AND season_player_id = ? AND result = 'pending'`).bind(round.id, spId).all();
  if (!results.some((b) => b.season_team_id === winnerTeamId)) throw new AppError('この選手に入札したチームではありません');
  const p = await getSeasonPlayer(db, session.season_id, spId);
  await db.batch([
    db.prepare(`INSERT INTO picks (season_id, session_id, round, pos, season_team_id, season_player_id, method, salary_at_pick, created_by)
      VALUES (?, ?, 1, 0, ?, ?, 'bid', ?, 'admin')`).bind(session.season_id, sessionId, winnerTeamId, spId, p.salary || 0),
    db.prepare(`UPDATE bids SET result = CASE WHEN season_team_id = ? THEN 'won' ELSE 'lost' END WHERE bid_round_id = ? AND season_player_id = ?`).bind(winnerTeamId, round.id, spId),
  ]);
  const w = await teamName(db, winnerTeamId);
  await queueNotification(db, { kind: 'bid', dedupeKey: `lottery:${sessionId}:${spId}`, sendAfter: nowMs, text: `【${session.label}】抽選の結果、${p.name} は ${w.name} が交渉権を獲得しました` });
  await maybeFinishBidRound(db, sessionId, round.id, nowMs);
}

async function maybeFinishBidRound(db, sessionId, roundId, nowMs) {
  const pending = await db.prepare(`SELECT COUNT(*) AS c FROM bids WHERE bid_round_id = ? AND result = 'pending'`).bind(roundId).first();
  if (pending.c > 0) return;
  await db.prepare(`UPDATE bid_rounds SET status = 'resolved' WHERE id = ?`).bind(roundId).run();
  const need = await teamsNeedingBid(db, sessionId);
  const finished = await getFinished(db, sessionId);
  if (need.filter((t) => !finished.has(t)).length === 0) {
    // 1巡目確定 → 2巡目から通常進行
    await db.prepare(`UPDATE draft_sessions SET status = 'active', current_round = 2, current_pos = 0, current_team_id = NULL WHERE id = ?`).bind(sessionId).run();
    await advance(db, sessionId, nowMs);
  }
}

/**
 * 指名を取り消して、その手番をやり直す（管理者）。
 * ・そのセッションで最も新しい指名（のあとに自動パスしかないとき）だけ対象
 * ・1位入札の結果は対象外
 */
export async function voidAndRedo(db, pickId, actor, nowMs) {
  const pick = await db.prepare('SELECT * FROM picks WHERE id = ? AND voided = 0').bind(pickId).first();
  if (!pick) throw new AppError('指名が見つかりません（取消済みの可能性があります）', 404);
  if (pick.method === 'bid') throw new AppError('1位入札の結果は「取消」のみできます。入札からやり直してください');
  const session = await getSession(db, pick.session_id);
  if (!['active', 'paused', 'completed'].includes(session.status)) throw new AppError('このセッションの状態では、手番をやり直せません');
  const season = await getSeason(db, session.season_id);
  const { results: later } = await db.prepare('SELECT * FROM picks WHERE session_id = ? AND voided = 0 AND id > ? ORDER BY id').bind(session.id, pick.id).all();
  if (later.some((x) => x.method !== 'pass_limit')) throw new AppError('これより新しい指名があるため、手番をやり直せません。新しい指名から順に取り消してください');
  const info = await db.prepare(`SELECT pl.name AS player_name, st.name AS team_name FROM picks p
    LEFT JOIN season_players sp ON sp.id = p.season_player_id LEFT JOIN players pl ON pl.id = sp.player_id
    JOIN season_teams st ON st.id = p.season_team_id WHERE p.id = ?`).bind(pick.id).first();
  const stmts = [];
  for (const x of [pick, ...later]) {
    stmts.push(db.prepare('UPDATE picks SET voided = 1 WHERE id = ?').bind(x.id));
    // やり直した手番の通知が「送信済みの重複」として握りつぶされないよう、この手番の指名・自動・リマインド通知の記録を消す
    stmts.push(db.prepare('DELETE FROM notification_logs WHERE dedupe_key IN (?, ?, ?, ?, ?, ?)').bind(`pick:${session.id}:${x.round}:${x.season_team_id}`, `auto:${session.id}:${x.round}:${x.season_team_id}`, `remind:${session.id}:${x.round}:${x.season_team_id}`, `remind:${session.id}:${x.round}:${x.season_team_id}:60`, `remind:${session.id}:${x.round}:${x.season_team_id}:30`, `remind:${session.id}:${x.round}:${x.season_team_id}:half`));
    if (x.method === 'pass_limit') {
      stmts.push(db.prepare(`UPDATE team_session_states SET finished = 0, finished_reason = NULL WHERE session_id = ? AND season_team_id = ? AND finished_reason = 'limit70'`).bind(session.id, x.season_team_id));
    }
  }
  stmts.push(db.prepare('INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)').bind(actor, 'void_redo', JSON.stringify({ pick, later: later.map((x) => x.id) })));
  await db.batch(stmts);
  const wasPaused = session.status === 'paused';
  await startTurn(db, session, season, { round: pick.round, pos: pick.pos, teamId: pick.season_team_id }, nowMs);
  if (wasPaused) {
    const cur = await getSession(db, session.id);
    const remaining = cur.deadline_at ? Math.max(0, Date.parse(cur.deadline_at) - nowMs) : null;
    await db.prepare(`UPDATE draft_sessions SET status = 'paused', paused_remaining_ms = ?, deadline_at = NULL WHERE id = ?`).bind(remaining, session.id).run();
  }
  const cur2 = await getSession(db, session.id);
  await queueNotification(db, {
    kind: 'turn', dedupeKey: `redo:${session.id}:${pick.id}`, sendAfter: nowMs, teamId: pick.season_team_id,
    text: `【${session.label}】${pick.round}巡目 ${info.team_name}：${info.player_name ? `${info.player_name} の指名` : 'パス'}を取り消しました。手番をやり直します${cur2.deadline_at ? `（締切 ${fmtJst(Date.parse(cur2.deadline_at))}）` : '（一時停止中）'}`,
  });
  return { round: pick.round, teamId: pick.season_team_id };
}

/** 管理者による指名取消（取消済みにする。進行位置は変えない） */
export async function voidPick(db, pickId, actor) {
  const pick = await db.prepare('SELECT * FROM picks WHERE id = ?').bind(pickId).first();
  if (!pick) throw new AppError('指名が見つかりません', 404);
  await db.batch([
    db.prepare('UPDATE picks SET voided = 1 WHERE id = ?').bind(pickId),
    db.prepare('INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)').bind(actor, 'void_pick', JSON.stringify(pick)),
  ]);
}
