// 選手データ・成績データの取込
import { normalizeName } from './logic.js';
import { AppError } from './engine.js';

const ROSTER = { '支配下': 'shihaka', shihaka: 'shihaka', '育成': 'ikusei', ikusei: 'ikusei' };
const POOL = { '再分配': 'redistribution', redistribution: 'redistribution', '新加入': 'newcomer', newcomer: 'newcomer' };
const STATUS = { '': 'active', active: 'active', '現役': 'active', mlb: 'mlb', 'MLB': 'mlb', 'MLB移籍': 'mlb', retired: 'retired', '引退': 'retired', other: 'other', 'その他': 'other' };

function clean(row) {
  const s = (v) => (v == null ? '' : String(v).trim());
  const salary = Number(s(row.salary).replace(/[,万円]/g, '')) || 0;
  return {
    name: s(row.name).replace(/[\s　]/g, ''),
    name_kana: s(row.name_kana) || null,
    birth_date: s(row.birth_date).replace(/\//g, '-') || null,
    npb_id: s(row.npb_id) || null,
    npb_team_code: s(row.npb_team_code) || null,
    roster_class: ROSTER[s(row.roster_class)] || 'shihaka',
    pool: POOL[s(row.pool)] || 'redistribution',
    status: STATUS[s(row.status)] || 'active',
    position: s(row.position) || null,
    pitcher_role: s(row.pitcher_role) || null,
    salary,
    newcomer_type: s(row.newcomer_type) || null,
    uniform_no: s(row.uniform_no) || null,
    throws: s(row.throws) || null,
    bats: s(row.bats) || null,
    note: s(row.note) || null,
  };
}

async function loadPlayers(db) {
  const { results } = await db.prepare('SELECT id, npb_id, name, birth_date FROM players').all();
  const byNpb = new Map(), byNameBirth = new Map(), byName = new Map();
  for (const p of results) {
    if (p.npb_id) byNpb.set(p.npb_id, p);
    const n = normalizeName(p.name);
    if (p.birth_date) byNameBirth.set(`${n}|${p.birth_date}`, p);
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(p);
  }
  return { byNpb, byNameBirth, byName };
}

function matchPlayer(maps, r) {
  if (r.npb_id && maps.byNpb.has(r.npb_id)) return { player: maps.byNpb.get(r.npb_id), how: 'npb_id' };
  const n = normalizeName(r.name);
  if (r.birth_date && maps.byNameBirth.has(`${n}|${r.birth_date}`)) return { player: maps.byNameBirth.get(`${n}|${r.birth_date}`), how: 'name_birth' };
  const cands = maps.byName.get(n) || [];
  if (cands.length === 1 && (!r.birth_date || !cands[0].birth_date)) return { player: cands[0], how: 'name_only' };
  if (cands.length > 1) return { player: null, how: 'ambiguous' };
  return { player: null, how: 'new' };
}

export async function previewPlayerImport(db, seasonId, rawRows) {
  if (!Array.isArray(rawRows) || !rawRows.length) throw new AppError('データが空です');
  const rows = rawRows.map(clean);
  const maps = await loadPlayers(db);
  const { results: existing } = await db.prepare('SELECT sp.*, pl.name FROM season_players sp JOIN players pl ON pl.id = sp.player_id WHERE sp.season_id = ?').bind(seasonId).all();
  const existingByPlayer = new Map(existing.map((e) => [e.player_id, e]));
  const seen = new Map();
  const out = [];
  const summary = { total: rows.length, new_player: 0, matched: 0, update_in_season: 0, warnings: 0, errors: 0 };
  rows.forEach((r, i) => {
    const warnings = [], errors = [];
    if (!r.name) errors.push('名前がありません');
    const key = `${normalizeName(r.name)}|${r.birth_date || ''}|${r.npb_team_code || ''}`;
    if (seen.has(key)) errors.push(`${seen.get(key) + 1}行目と重複しています`);
    seen.set(key, i);
    const m = matchPlayer(maps, r);
    if (m.how === 'ambiguous') warnings.push('同名の選手が複数います（生年月日かNPB IDを入れてください）。新規として登録します');
    if (m.how === 'name_only') warnings.push('名前だけで既存選手と照合しました');
    if (!r.salary && r.roster_class === 'shihaka' && r.pool === 'redistribution') warnings.push('年俸が0です');
    if (!r.position) warnings.push('守備位置がありません');
    if (m.player) summary.matched++; else summary.new_player++;
    const inSeason = m.player && existingByPlayer.get(m.player.id);
    if (inSeason) summary.update_in_season++;
    if (warnings.length) summary.warnings++;
    if (errors.length) summary.errors++;
    out.push({ line: i + 1, ...r, match: m.how, player_id: m.player?.id || null, in_season: !!inSeason, before_salary: inSeason?.salary ?? null, warnings, errors });
  });
  return { summary, rows: out };
}

export async function commitPlayerImport(db, seasonId, rawRows) {
  const preview = await previewPlayerImport(db, seasonId, rawRows);
  if (preview.summary.errors) throw new AppError(`エラーのある行が${preview.summary.errors}件あります。修正してから取り込んでください`);
  // 1) 新規選手を作成
  const newRows = preview.rows.filter((r) => !r.player_id);
  for (let i = 0; i < newRows.length; i += 50) {
    await db.batch(newRows.slice(i, i + 50).map((r) => db.prepare(
      'INSERT INTO players (npb_id, name, name_kana, birth_date, throws, bats) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(r.npb_id, r.name, r.name_kana, r.birth_date, r.throws, r.bats)));
  }
  // 新規分のIDを引き直す（直近に作成したものを名前＋生年月日で対応付け）
  if (newRows.length) {
    const { results } = await db.prepare('SELECT id, name, birth_date, npb_id FROM players ORDER BY id DESC LIMIT ?').bind(newRows.length).all();
    const pool = [...results];
    for (const r of newRows) {
      const idx = pool.findIndex((p) => p.name === r.name && (p.birth_date || null) === (r.birth_date || null));
      if (idx >= 0) { r.player_id = pool[idx].id; pool.splice(idx, 1); }
    }
  }
  // 2) 既存選手の情報を更新し、シーズン選手を登録/更新
  const stmts = [];
  for (const r of preview.rows) {
    if (!r.player_id) continue;
    stmts.push(db.prepare(`UPDATE players SET name = ?, npb_id = COALESCE(?, npb_id), name_kana = COALESCE(?, name_kana),
      birth_date = COALESCE(?, birth_date), throws = COALESCE(?, throws), bats = COALESCE(?, bats)
      WHERE id = ? AND (name IS NOT ? OR npb_id IS NOT COALESCE(?, npb_id) OR name_kana IS NOT COALESCE(?, name_kana)
        OR birth_date IS NOT COALESCE(?, birth_date) OR throws IS NOT COALESCE(?, throws) OR bats IS NOT COALESCE(?, bats))`)
      .bind(r.name, r.npb_id, r.name_kana, r.birth_date, r.throws, r.bats, r.player_id,
        r.name, r.npb_id, r.name_kana, r.birth_date, r.throws, r.bats));
    stmts.push(db.prepare(`INSERT INTO season_players (season_id, player_id, pool, roster_class, npb_team_code, status, position, pitcher_role, salary, newcomer_type, uniform_no, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(season_id, player_id) DO UPDATE SET pool = excluded.pool, roster_class = excluded.roster_class, npb_team_code = excluded.npb_team_code,
        status = excluded.status, position = excluded.position, pitcher_role = COALESCE(excluded.pitcher_role, season_players.pitcher_role),
        salary = excluded.salary, newcomer_type = excluded.newcomer_type, uniform_no = excluded.uniform_no, note = excluded.note
      WHERE season_players.pool IS NOT excluded.pool OR season_players.roster_class IS NOT excluded.roster_class
        OR season_players.npb_team_code IS NOT excluded.npb_team_code OR season_players.status IS NOT excluded.status
        OR season_players.position IS NOT excluded.position OR season_players.pitcher_role IS NOT COALESCE(excluded.pitcher_role, season_players.pitcher_role)
        OR season_players.salary IS NOT excluded.salary OR season_players.newcomer_type IS NOT excluded.newcomer_type
        OR season_players.uniform_no IS NOT excluded.uniform_no OR season_players.note IS NOT excluded.note`)
      .bind(seasonId, r.player_id, r.pool, r.roster_class, r.npb_team_code, r.status, r.position, r.pitcher_role, r.salary, r.newcomer_type, r.uniform_no, r.note));
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  await db.prepare('INSERT INTO import_batches (season_id, kind, summary) VALUES (?, ?, ?)').bind(seasonId, 'players', JSON.stringify(preview.summary)).run();
  return preview.summary;
}

/**
 * 成績取込
 * rows: [{ npb_id?, name, team_code, level: first|farm, kind: batting|pitching, data: {...} }]
 */
export async function importStats(db, seasonId, year, rows) {
  const { results } = await db.prepare(`SELECT pl.id, pl.name, pl.npb_id, sp.npb_team_code FROM season_players sp JOIN players pl ON pl.id = sp.player_id WHERE sp.season_id = ?`).bind(seasonId).all();
  const byNpb = new Map(), byNameTeam = new Map(), byName = new Map();
  for (const p of results) {
    if (p.npb_id) byNpb.set(p.npb_id, p.id);
    const n = normalizeName(p.name);
    byNameTeam.set(`${n}|${p.npb_team_code}`, p.id);
    byName.set(n, byName.has(n) ? null : p.id); // 同名は曖昧として null
  }
  // 既に同じ内容が入っている行は書き込まない（D1の書き込み行数の節約。読み取りは書き込みより安い）
  const { results: cur } = await db.prepare('SELECT player_id, level, kind, team_code, data_json FROM player_stats WHERE year = ?').bind(year).all();
  const existing = new Map(cur.map(x => [`${x.player_id}|${x.level}|${x.kind}`, x]));
  const unmatched = [];
  const stmts = [];
  let unchanged = 0;
  for (const r of rows) {
    const n = normalizeName(r.name);
    const pid = (r.npb_id && byNpb.get(r.npb_id)) || byNameTeam.get(`${n}|${r.team_code}`) || byName.get(n);
    if (!pid) { unmatched.push(`${r.name}（${r.team_code}）`); continue; }
    const json = JSON.stringify(r.data || {});
    const old = existing.get(`${pid}|${r.level}|${r.kind}`);
    if (old && old.data_json === json && (old.team_code ?? null) === (r.team_code ?? null)) { unchanged++; continue; }
    existing.set(`${pid}|${r.level}|${r.kind}`, { data_json: json, team_code: r.team_code ?? null });
    stmts.push(db.prepare(`INSERT INTO player_stats (player_id, year, level, kind, team_code, data_json) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_id, year, level, kind) DO UPDATE SET team_code = excluded.team_code, data_json = excluded.data_json`)
      .bind(pid, year, r.level, r.kind, r.team_code, json));
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return { imported: stmts.length, unchanged, unmatched };
}
