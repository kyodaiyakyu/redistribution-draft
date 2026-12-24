// ドラフト進行の純粋ロジック（DBに依存しない。テスト対象）

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

/**
 * 巡目ごとの指名順（NPBドラフト方式）
 * baseOrder: 抽選順（ウェーバー順）のチームID配列
 * 1位入札あり: 2巡目=ウェーバー(昇順), 3巡目=逆ウェーバー, 以降交互（偶数巡=昇順）
 * 1位入札なし: 1巡目=ウェーバー(昇順), 2巡目=逆, 以降交互（奇数巡=昇順）
 */
export function orderForRound(baseOrder, round, hasFirstRoundBid) {
  const ascending = hasFirstRoundBid ? round % 2 === 0 : round % 2 === 1;
  return ascending ? [...baseOrder] : [...baseOrder].reverse();
}

/** "HH:MM" → 分 */
function hm(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

/** その時刻（UTCミリ秒）が夜間停止中か */
export function isInPause(ms, pause) {
  if (!pause || !pause.enabled) return false;
  const jst = new Date(ms + JST_OFFSET_MS);
  const minutes = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  const s = hm(pause.start), e = hm(pause.end);
  if (s === e) return false;
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/** ms以降で最初に停止が始まる時刻と終わる時刻（UTCミリ秒） */
function nextPauseWindow(ms, pause) {
  const s = hm(pause.start), e = hm(pause.end);
  const jstMidnight = Math.floor((ms + JST_OFFSET_MS) / DAY) * DAY - JST_OFFSET_MS;
  for (let d = -1; d <= 2; d++) {
    const startMs = jstMidnight + d * DAY + s * MIN;
    let endMs = jstMidnight + d * DAY + e * MIN;
    if (e <= s) endMs += DAY;
    if (endMs > ms) return { startMs, endMs };
  }
  return null;
}

/**
 * 締切計算: 開始時刻から「停止中でない時間」だけを limitMin 分数えた時刻
 */
export function computeDeadline(startMs, limitMin, pause) {
  let t = startMs;
  let remaining = limitMin * MIN;
  if (!pause || !pause.enabled || hm(pause.start) === hm(pause.end)) return t + remaining;
  for (let guard = 0; guard < 1000; guard++) {
    if (isInPause(t, pause)) {
      t = nextPauseWindow(t, pause).endMs;
      continue;
    }
    const w = nextPauseWindow(t, pause);
    const available = w.startMs - t;
    if (remaining <= available) return t + remaining;
    remaining -= available;
    t = w.endMs;
  }
  return t + remaining;
}

/** 停止中なら停止明けの時刻、そうでなければそのまま */
export function activeMs(fromMs, toMs, pause) {
  if (toMs <= fromMs) return 0;
  if (!pause || !pause.enabled || hm(pause.start) === hm(pause.end)) return toMs - fromMs;
  let t = fromMs, sum = 0;
  for (let guard = 0; guard < 1000 && t < toMs; guard++) {
    if (isInPause(t, pause)) { t = nextPauseWindow(t, pause).endMs; continue; }
    const w = nextPauseWindow(t, pause);
    sum += Math.min(w.startMs, toMs) - t;
    t = w.endMs;
  }
  return sum;
}

export function nextActiveTime(ms, pause) {
  if (!isInPause(ms, pause)) return ms;
  return nextPauseWindow(ms, pause).endMs;
}

/**
 * 次の手番を求める
 * session: { has_first_round_bid, max_rounds }
 * baseOrder: チームID配列
 * from: { round, pos }（この位置の「次」から探す。最初は {round: 開始巡, pos: -1}）
 * finished: Set<teamId>（選択終了）
 * pickedInRound: (round, teamId) => boolean（その巡目で既に指名/パス済みか）
 * 戻り値: { round, pos, teamId } もしくは null（セッション終了）
 */
export function findNextTurn(session, baseOrder, from, finished, pickedInRound) {
  const n = baseOrder.length;
  if (n === 0) return null;
  if (baseOrder.every((t) => finished.has(t))) return null;
  let round = from.round;
  let pos = from.pos + 1;
  for (let guard = 0; guard < 100000; guard++) {
    if (pos >= n) { round += 1; pos = 0; }
    if (session.max_rounds && round > session.max_rounds) return null;
    const order = orderForRound(baseOrder, round, !!session.has_first_round_bid);
    const teamId = order[pos];
    if (!finished.has(teamId) && !pickedInRound(round, teamId)) {
      return { round, pos, teamId };
    }
    pos += 1;
  }
  return null;
}

/**
 * 時間切れ時の自動処理の判定
 * queue: [{ season_player_id, salary, drafted }]（優先順）
 * team: { shihakaCount, salaryUsed }
 * rules: { countsLimit, limit, capApplies, cap, autoMode }
 * 戻り値: { action: 'pick', season_player_id } | { action: 'pass_limit' } | { action: 'pass' }
 */
export function decideAutoAction(queue, team, rules) {
  if (rules.countsLimit && team.shihakaCount >= rules.limit) return { action: 'pass_limit' };
  if (rules.autoMode === 'pass') return { action: 'pass' };
  for (const q of queue) {
    if (q.drafted) continue;
    if (rules.capApplies && team.salaryUsed + (q.salary || 0) > rules.cap) continue;
    return { action: 'pick', season_player_id: q.season_player_id };
  }
  return { action: 'pass' };
}

/**
 * 手動指名の可否
 * 戻り値: null（OK）またはエラーメッセージ
 */
export function validateManualPick(player, team, rules) {
  if (!player) return '選手が見つかりません';
  if (player.drafted) return 'この選手は既に指名されています';
  if (player.pool !== rules.pool) return 'このセッションでは指名できない選手です';
  if (rules.countsLimit && team.shihakaCount + 1 > rules.limit) return `支配下${rules.limit}人枠を超えるため指名できません（選択終了してください）`;
  if (rules.capApplies && team.salaryUsed + (player.salary || 0) > rules.cap) return 'サラリーキャップを超えるため指名できません';
  return null;
}

/**
 * 1位入札の集計
 * bids: [{ season_team_id, season_player_id }]
 * 戻り値: { decided: [{teamId, playerId}], contested: [{playerId, teamIds}] }
 */
export function tallyBids(bids) {
  const byPlayer = new Map();
  for (const b of bids) {
    if (!byPlayer.has(b.season_player_id)) byPlayer.set(b.season_player_id, []);
    byPlayer.get(b.season_player_id).push(b.season_team_id);
  }
  const decided = [], contested = [];
  for (const [playerId, teamIds] of byPlayer) {
    if (teamIds.length === 1) decided.push({ teamId: teamIds[0], playerId });
    else contested.push({ playerId, teamIds });
  }
  return { decided, contested };
}

/** 名前の正規化（名寄せ用） */
export function normalizeName(s) {
  if (!s) return '';
  return String(s)
    .normalize('NFKC')
    .replace(/[\s　・･．.]/g, '')
    .replace(/髙/g, '高').replace(/﨑/g, '崎').replace(/濵/g, '浜').replace(/德/g, '徳')
    .replace(/瀨/g, '瀬').replace(/邊/g, '辺').replace(/邉/g, '辺').replace(/齋/g, '斎').replace(/齊/g, '斉')
    .toLowerCase();
}

/**
 * Discordのメンション先。1チームで複数人登録できる（season_teams.discord_user_id にカンマ区切りで保存）。
 * 「123…」「<@123…>」のどちらでも、区切りはカンマ・読点・空白・改行のどれでもよい。
 */
export function parseDiscordIds(value) {
  const ids = String(value ?? '').split(/[\s,、，]+/).map((x) => x.replace(/^<@!?/, '').replace(/>$/, '')).filter((x) => /^\d+$/.test(x));
  return [...new Set(ids)];
}
