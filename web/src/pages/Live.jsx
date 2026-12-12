import React, { useEffect, useRef, useState } from 'react';
import { useDraft } from './useState.js';
import { api, posColor, npbStyle } from '../api.js';
import { roleOf } from '../role.js';
import { orderForRound } from '../../../worker/src/logic.js';

const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const pad = (n) => String(n).padStart(2, '0');
function fmtRemain(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

// 今後の手番（予定）。今の巡の残り→次の巡の順。選択終了したチームは考慮しないので「予定」と表示する
function upcoming(session, count) {
  const base = session.order || [];
  if (!base.length || session.status !== 'active') return [];
  const out = [];
  let round = session.current_round; let pos = session.current_pos + 1;
  while (out.length < count && round <= (session.max_rounds || 70)) {
    const ord = orderForRound(base, round, !!session.has_first_round_bid);
    for (; pos < ord.length && out.length < count; pos++) out.push({ round, teamId: ord[pos] });
    round += 1; pos = 0;
  }
  return out;
}

// 大画面向けのライブ表示（通話しながら全員で眺める用）
export default function Live() {
  const { state, picks, error } = useDraft((s) => (s?.sessions?.some((x) => x.status === 'active' || x.status === 'bidding') ? 5000 : 30000));
  const [stats, setStats] = useState({});
  const [tick, setTick] = useState(0);
  const [pinned, setPinned] = useState(null); // 最近の指名をクリックして発表カードに表示する指名
  const offset = useRef(0);
  const root = useRef(null);
  const year = state?.season?.year;
  useEffect(() => { if (!year) return; api(`/api/stats?year=${year}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {}); }, [year]);
  useEffect(() => { if (state?.now) offset.current = state.now - Date.now(); }, [state?.now]);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);

  if (error && !state) return <p className="err">{error}</p>;
  if (!state) return <p>読み込み中…</p>;
  if (!state.season) return <p>シーズンがまだ作成されていません。</p>;
  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]));
  const cur = state.sessions.find((s) => ['active', 'bidding'].includes(s.status)) || state.sessions.find((s) => s.status === 'paused')
    || [...state.sessions].reverse().find((s) => s.status === 'completed') || state.sessions[0];
  const serverNow = Date.now() + offset.current;
  const team = teamById[cur.current_team_id];
  const remain = cur.status === 'active' && cur.deadline_at ? Date.parse(cur.deadline_at) - serverNow : null;
  const recent = [...picks].filter((p) => p.session_id === cur.id).sort((a, b) => b.id - a.id).slice(0, 8);
  const next = upcoming(cur, 4);
  // 指名発表カード: クリックで選んだ指名、なければ直近の指名（パスは除く）
  const card = recent.find((p) => p.id === pinned) || recent.find((p) => p.player_name);
  const headline = {
    active: team ? team.name : '', bidding: '1位入札 受付中', paused: '一時停止中', pending: 'ドラフト開始前', completed: '全指名が終了しました',
  }[cur.status] || '';
  const sub = cur.status === 'active' ? `${cur.current_round}巡目の手番` : cur.status === 'paused' ? `再開すると残り ${fmtRemain(cur.paused_remaining_ms || 0)} から再開します` : '';
  const urgent = remain != null && remain <= 5 * 60 * 1000;
  void tick;

  return (<div className="live" ref={root}>
    <div className="live-top">
      <span>{state.season.name}</span>
      <b>{cur.label}</b>
      <button className="sub" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen?.())}>全画面</button>
    </div>
    <div className="live-main" style={team ? { borderLeftColor: team.color || '#1d5139' } : {}}>
      <div className="live-sub">{sub}</div>
      <div className="live-team" style={team ? { color: team.color || undefined } : {}}>{headline}</div>
      {cur.status === 'active' && <div className={`live-clock${urgent ? ' urgent' : ''}`}>{remain == null ? '--:--' : remain <= 0 ? '時間切れ処理中…' : fmtRemain(remain)}</div>}
    </div>
    {card && (<div className="live-card" style={{ borderLeftColor: teamById[card.season_team_id]?.color || '#1d5139' }}>
      <div className="lc-team" style={{ color: teamById[card.season_team_id]?.color || undefined }}>{teamById[card.season_team_id]?.name}</div>
      <div className="lc-name">{card.player_name}</div>
      <div className="lc-info">{card.position}</div>
      <div className="lc-info">{TEAMS[card.npb_team_code] || ''}</div>
    </div>)}
    {next.length > 0 && <div className="live-next"><b>次の手番（予定）</b>{next.map((n, i) => (
      <span key={i} className="live-chip" style={{ background: teamById[n.teamId]?.color || '#1d5139' }}>{n.round !== cur.current_round ? `${n.round}巡 ` : ''}{teamById[n.teamId]?.name}</span>))}</div>}
    <div className="live-feed"><b>最近の指名</b>
      {recent.length === 0 && <p style={{ opacity: .7 }}>まだ指名はありません。</p>}
      {recent.map((p) => (<div key={p.id} className="live-pick" style={p.player_name ? { cursor: 'pointer' } : {}} title={p.player_name ? 'クリックで発表カードに表示' : ''} onClick={() => p.player_name && setPinned(p.id)}>
        <span className="live-chip" style={{ background: teamById[p.season_team_id]?.color || '#1d5139' }}>{teamById[p.season_team_id]?.name}</span>
        <span className="live-round">{p.round}巡</span>
        {p.player_name
          ? <><span className="live-name" style={{ background: posColor(p.position, p.position === '投手' ? roleOf(stats, p.player_id) : '') }}>{p.player_name}</span>
            <span>{p.position}</span>
            {p.npb_team_code && <span className="live-from" style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code] || ''}</span>}</>
          : <span style={{ opacity: .7 }}>パス</span>}
      </div>))}
    </div>
  </div>);
}
