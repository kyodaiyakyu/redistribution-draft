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

// 指名発表カード（縦横比 11:10）。選手名・ポジション・元球団は左端をそろえ、中央付近に置く。下部に赤字のKBS
const nameSize = (n) => (n <= 5 ? 9 : n <= 8 ? 7 : 5.4); // 名前の長さで文字の大きさ(cqw)を変える
function AnnounceCard({ color, team, name, pos, from }) {
  return (<div className="live-card" style={{ borderLeftColor: color || '#1d5139' }}>
    <div className="lc-team" style={{ color: color || undefined }}>{team}</div>
    <div className="lc-mid">
      <div className="lc-name" style={{ fontSize: `${nameSize([...(name || '')].length)}cqw` }}>{name}</div>
      <div className="lc-info">{pos}</div>
      <div className="lc-info">{from}</div>
    </div>
    <div className="lc-ad">KBS</div>
  </div>);
}

// 大画面向けのライブ表示（通話しながら全員で眺める用）
export default function Live() {
  const { state, picks, error } = useDraft((s) => (s?.sessions?.some((x) => x.status === 'active' || x.status === 'bidding') ? 5000 : 30000));
  const [stats, setStats] = useState({});
  const [tick, setTick] = useState(0);
  const [reveal, setReveal] = useState(null); // 1位入札の結果発表 {items:[{teamId,bid,n}], idx}
  const [lastBids, setLastBids] = useState(null); // 直近の入札ラウンド（再生用）
  const watching = useRef(false); // 入札受付中を見ていた（締切の瞬間を検出する）
  const stateRef = useRef(null);
  const [announce, setAnnounce] = useState(null); // 全画面中、新しい指名が入ったら発表カードを大きく出す(指名のid)
  const seenPick = useRef(null);
  const [fs, setFs] = useState(false); // 全画面表示中
  const [pinned, setPinned] = useState(null); // 最近の指名をクリックして発表カードに表示する指名
  const offset = useRef(0);
  const root = useRef(null);
  const year = state?.season?.year;
  stateRef.current = state;
  const liveSession = state?.sessions?.find((x) => ['active', 'bidding'].includes(x.status)) || null;
  const bidSid = liveSession?.has_first_round_bid ? liveSession.id : null;
  const bidStatus = liveSession?.status;
  // 入札結果発表の並び: ウェーバー順（指名順）が下位のチームから
  const buildReveal = (sid, round) => {
    const order = stateRef.current?.sessions?.find((x) => x.id === sid)?.order || [];
    const bids = round.bids || [];
    const cnt = {}; bids.forEach((b) => { cnt[b.season_player_id] = (cnt[b.season_player_id] || 0) + 1; });
    const items = [...order].reverse().map((t) => bids.find((b) => b.season_team_id === t)).filter(Boolean)
      .map((b) => ({ teamId: b.season_team_id, bid: b, n: cnt[b.season_player_id] }));
    return items.length ? { items, idx: 0 } : null;
  };
  useEffect(() => {
    if (!bidSid) return undefined;
    let dead = false;
    const load = () => api(`/api/sessions/${bidSid}/bids`).then((info) => {
      if (dead) return;
      const r = info.rounds[info.rounds.length - 1];
      if (!r) return;
      if (r.status === 'open') { watching.current = true; setLastBids(null); return; }
      setLastBids({ sid: bidSid, round: r });
      if (watching.current) { watching.current = false; setReveal(buildReveal(bidSid, r)); } // 締切の瞬間に発表を始める
    }).catch(() => {});
    load();
    const t = setInterval(() => { if (bidStatus === 'bidding' || watching.current) load(); }, 4000);
    return () => { dead = true; clearInterval(t); };
  }, [bidSid, bidStatus]);
  useEffect(() => {
    if (!state || !picks) return;
    // 1位入札の結果（入札があるセッションの1巡目）は結果発表で出すので、ここでは対象外
    const ok = picks.filter((p) => p.player_name && !(p.round === 1 && state.sessions.find((x) => x.id === p.session_id)?.has_first_round_bid));
    const mx = ok.reduce((m, p) => Math.max(m, p.id), 0);
    if (seenPick.current == null) { seenPick.current = mx; return; } // 開いた時点の指名では出さない
    if (mx > seenPick.current) { seenPick.current = mx; if (document.fullscreenElement) setAnnounce(mx); }
  }, [picks, state]);
  useEffect(() => {
    if (announce == null) return undefined;
    const t = setTimeout(() => setAnnounce(null), 12000);
    return () => clearTimeout(t);
  }, [announce]);
  useEffect(() => {
    if (!reveal) return undefined;
    const t = setTimeout(() => setReveal((r) => (r && r.idx + 1 < r.items.length ? { ...r, idx: r.idx + 1 } : null)), 8000);
    return () => clearTimeout(t);
  }, [reveal?.idx, !!reveal]);
  useEffect(() => { if (!year) return; api(`/api/stats?year=${year}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {}); }, [year]);
  useEffect(() => { if (state?.now) offset.current = state.now - Date.now(); }, [state?.now]);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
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
  // 1位入札の受付中・結果発表中は、1巡目の指名（入札結果）を隠す
  const hideR1 = !!cur.has_first_round_bid && (cur.status === 'bidding' || !!reveal);
  const recent = [...picks].filter((p) => p.session_id === cur.id && !(hideR1 && p.round === 1)).sort((a, b) => b.id - a.id).slice(0, 8);
  const next = upcoming(cur, 4);
  const announceCard = announce != null ? picks.find((p) => p.id === announce) : null;
  // 指名発表カード: クリックで選んだ指名、なければ直近の指名（パスは除く）
  const card = recent.find((p) => p.id === pinned) || recent.find((p) => p.player_name);
  const headline = {
    active: team ? team.name : '', bidding: '1位入札 受付中', paused: '一時停止中', pending: 'ドラフト開始前', completed: '全指名が終了しました',
  }[cur.status] || '';
  const sub = cur.status === 'active' ? `${cur.current_round}巡目の手番` : cur.status === 'paused' ? `再開すると残り ${fmtRemain(cur.paused_remaining_ms || 0)} から再開します` : '';
  const urgent = remain != null && remain <= 5 * 60 * 1000;
  void tick;

  return (<div className={`live${fs && (reveal || announce != null) ? ' live-fs-reveal' : ''}`} ref={root}>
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
    {reveal && (() => {
      const it = reveal.items[reveal.idx]; const t = teamById[it.teamId]; const last = reveal.idx + 1 >= reveal.items.length;
      return (<>
        <div className="lc-bar"><span>1位入札 結果発表（{reveal.idx + 1} / {reveal.items.length}）</span>
          <span>{reveal.idx > 0 && <button className="sub" onClick={() => setReveal({ ...reveal, idx: reveal.idx - 1 })}>前へ</button>}
            {!last && <button onClick={() => setReveal({ ...reveal, idx: reveal.idx + 1 })}>次へ</button>}
            <button className="sub" onClick={() => setReveal(null)}>閉じる</button></span></div>
        <AnnounceCard color={t?.color} team={t?.name} name={it.bid.player_name} pos={it.bid.position} from={TEAMS[it.bid.npb_team_code] || ''} />
      </>);
    })()}
    {!reveal && lastBids && lastBids.round.bids?.length > 0 && <div><button className="sub" onClick={() => setReveal(buildReveal(lastBids.sid, lastBids.round))}>1位入札の結果発表を再生</button></div>}
    {!reveal && announceCard && (<>
      <div className="lc-bar"><span>指名発表</span><span><button className="sub" onClick={() => setAnnounce(null)}>閉じる</button></span></div>
      <AnnounceCard color={teamById[announceCard.season_team_id]?.color} team={teamById[announceCard.season_team_id]?.name} name={announceCard.player_name} pos={announceCard.position} from={TEAMS[announceCard.npb_team_code] || ''} />
    </>)}
    {!reveal && !announceCard && card && <AnnounceCard color={teamById[card.season_team_id]?.color} team={teamById[card.season_team_id]?.name} name={card.player_name} pos={card.position} from={TEAMS[card.npb_team_code] || ''} />}
    {next.length > 0 && <div className="live-next"><b>次の手番（予定）</b>{next.map((n, i) => (
      <span key={i} className="live-chip" style={{ background: teamById[n.teamId]?.color || '#1d5139' }}>{n.round !== cur.current_round ? `${n.round}巡 ` : ''}{teamById[n.teamId]?.name}</span>))}</div>}
    <div className="live-feed"><b>最近の指名</b>
      {recent.length === 0 && <p style={{ opacity: .7 }}>{hideR1 ? '1位入札の結果は、発表までお待ちください。' : 'まだ指名はありません。'}</p>}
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
