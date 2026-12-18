import React, { useEffect, useRef, useState } from 'react';
import { useDraft } from './useState.js';
import { api, posColor, npbStyle } from '../api.js';
import { roleOf } from '../role.js';
import { orderForRound } from '../../../worker/src/logic.js';
import { drawBidGrid } from '../bidGridImage.js';
import { canvasToBlob } from '../lineupImage.js';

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
const nameSize = (n) => (n <= 5 ? 10.5 : n <= 8 ? 8.2 : 6.2); // 名前の長さで文字の大きさ(cqw)を変える

// KBSの文字は、フォントによって見た目の中心が左右にずれる（斜体・縁取り）ので、実際に描いて中心を測り、ずれを打ち消す
const KBS_FONT = '"Arial Black","Helvetica Neue",Arial,"Hiragino Sans",sans-serif';
let kbsShift = null;
function measureKbsShift() {
  const c = document.createElement('canvas'); c.width = 500; c.height = 220;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = `italic 900 100px ${KBS_FONT}`; g.textBaseline = 'alphabetic'; g.lineWidth = 4.5; g.lineJoin = 'round';
  const w = g.measureText('KBS').width; const x0 = 60;
  g.fillText('KBS', x0, 150); g.strokeText('KBS', x0, 150);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let lo = c.width, hi = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 40) { if (x < lo) lo = x; if (x > hi) hi = x; }
  if (hi < 0) return 0;
  return ((lo + hi) / 2 - (x0 + w / 2)) / 100; // 見た目の中心 - 文字枠の中心（em）
}
function KbsMark({ className }) {
  const [sh, setSh] = useState(kbsShift ?? 0);
  useEffect(() => {
    let dead = false;
    const run = () => { try { kbsShift = measureKbsShift(); if (!dead) setSh(kbsShift); } catch { /* 測れなければそのまま */ } };
    if (kbsShift != null) return undefined;
    (document.fonts?.ready || Promise.resolve()).then(run);
    return () => { dead = true; };
  }, []);
  return <div className={className}><span style={{ display: 'inline-block', transform: `translateX(${-sh}em)` }}>KBS</span></div>;
}

function AnnounceCard({ team, short, color, name, pos, from }) {
  return (<div className="live-card">
    <div className="lc-team"><span className="lc-logo" style={{ background: color || '#1d5139' }}>{short || [...(team || '')].slice(0, 2).join('')}</span><span>{team}</span></div>
    <div className="lc-mid">
      <div className="lc-name" style={{ fontSize: `${nameSize([...(name || '')].length)}cqw` }}>{name}</div>
      <div className="lc-info">{pos}</div>
      <div className="lc-info">{from}</div>
    </div>
    <KbsMark className="lc-ad" />
  </div>);
}

// 1巡目指名の一覧（4×3）。入札のたびに、そのときまでの各チームの状況をまとめる（左上が指名表の先頭のチーム、右下が最後のチーム）
function buildGridData(rounds, order, teamById) {
  if (!rounds?.length) return null;
  let last = -1; rounds.forEach((r, i) => { if (r.status !== 'open' && r.bids?.length) last = i; });
  if (last < 0) return null;
  const entry = {};
  for (let i = 0; i <= last; i++) {
    const bids = rounds[i].bids || []; const cnt = {};
    bids.forEach((b) => { cnt[b.season_player_id] = (cnt[b.season_player_id] || 0) + 1; });
    bids.forEach((b) => { entry[b.season_team_id] = { b, n: cnt[b.season_player_id], attempt: i }; });
  }
  const tag = (e) => (e.b.result === 'lost' ? '外れ' : e.b.result === 'pending' ? '抽選' : e.attempt < last ? '確定' : e.n > 1 ? '獲得' : '単独');
  const cells = order.map((t) => {
    const team = teamById[t]; const e = entry[t];
    return { teamId: t, team: team?.name || '', short: team?.short_name || [...(team?.name || '')].slice(0, 2).join(''), color: team?.color, tag: e ? tag(e) : '', name: e?.b.player_name || '', pos: e?.b.position || '', from: e ? (TEAMS[e.b.npb_team_code] || '') : '' };
  });
  const final = Object.values(entry).length > 0 && Object.values(entry).every((e) => e.b.result === 'won');
  return { cells, final, title: final ? '1巡目指名　確定' : `1巡目指名　第${last + 1}回入札の結果` };
}

function BidGrid({ data }) {
  // 選手名・チーム名の文字サイズは、12チームの中でいちばん小さくなる値にそろえる
  const len = (t) => Math.max(1, [...(t || '')].length);
  const nameFs = Math.min(4.2, ...data.cells.filter((c) => c.name).map((c) => 26 / len(c.name)));
  const teamFs = Math.min(1.9, ...data.cells.map((c) => 19 / len(c.team)));
  return (<div className="live-grid">
    <div className="bg-title">{data.title}</div>
    <div className="bg-cells">{data.cells.map((c) => (
      <div className="bg-cell" key={c.teamId}>
        <div className="bg-top"><span className="lc-logo" style={{ background: c.color || '#1d5139' }}>{c.short}</span><span className="bg-team" style={{ fontSize: `${teamFs}cqw` }}>{c.team}</span>{c.tag && <span className="bg-tag">{c.tag}</span>}</div>
        {c.name ? (<><div className="bg-name" style={{ fontSize: `${nameFs}cqw` }}>{c.name}</div>
          <div className="bg-info">{c.pos}</div><div className="bg-info">{c.from}</div></>) : <div className="bg-info">指名なし</div>}
      </div>))}</div>
    <KbsMark className="bg-kbs" />
  </div>);
}

// 大画面向けのライブ表示（通話しながら全員で眺める用）
export default function Live() {
  const { state, picks, error } = useDraft((s) => (!s ? 3000 : s.sessions?.some((x) => x.status === 'active' || x.status === 'bidding') ? 10000 : 30000));
  const [stats, setStats] = useState({});
  const [tick, setTick] = useState(0);
  const [reveal, setReveal] = useState(null); // 1位入札の結果発表 {items:[{teamId,bid,n}], idx}
  const [lastBids, setLastBids] = useState(null); // 直近の入札ラウンド（再生用）
  const [gridPinned, setGridPinned] = useState(false); // 一覧を出しっぱなしにする（結果発表のあと・ボタンで開いたとき）
  const [gridImg, setGridImg] = useState(null); // {url, blob, name}
  const prevReveal = useRef(null);
  const [bidRounds, setBidRounds] = useState(null); // 入札ラウンドの一覧 {sid, rounds}（1回目の結果の一覧表示用）
  const watching = useRef(false); // 入札受付中を見ていた（締切の瞬間を検出する）
  const stateRef = useRef(null);
  const [shown, setShown] = useState(null); // 発表カードに出している指名のid
  const [phase, setPhase] = useState('kbs'); // 'kbs'=KBSだけの画面 / 'card'=発表カード（フェードで切り替わる）
  const seenPick = useRef(null);
  const introTimer = useRef(null);
  useEffect(() => () => clearTimeout(introTimer.current), []);
  const [fs, setFs] = useState(false); // 全画面表示中
  const offset = useRef(0);
  const root = useRef(null);
  const year = state?.season?.year;
  stateRef.current = state;
  const liveSession = state?.sessions?.find((x) => ['active', 'bidding'].includes(x.status)) || null;
  const bidSess = liveSession?.has_first_round_bid ? liveSession : (!liveSession ? [...(state?.sessions || [])].reverse().find((x) => x.has_first_round_bid && ['paused', 'completed'].includes(x.status)) : null);
  const bidSid = bidSess ? bidSess.id : null;
  const bidStatus = liveSession?.status;
  // 入札結果発表の並び: ウェーバー順（指名順）が下位のチームから
  const buildReveal = (sid, round) => {
    const order = stateRef.current?.sessions?.find((x) => x.id === sid)?.order || [];
    const bids = round.bids || [];
    const cnt = {}; bids.forEach((b) => { cnt[b.season_player_id] = (cnt[b.season_player_id] || 0) + 1; });
    const items = order.map((t) => bids.find((b) => b.season_team_id === t)).filter(Boolean)
      .map((b) => ({ teamId: b.season_team_id, bid: b, n: cnt[b.season_player_id] }));
    return items.length ? { items, idx: 0, phase: 'kbs', to: null } : null; // 各カードの前にKBSだけの画面を挟む
  };
  useEffect(() => {
    if (!bidSid) return undefined;
    let dead = false;
    const load = () => api(`/api/sessions/${bidSid}/bids`).then((info) => {
      if (dead) return;
      const r = info.rounds[info.rounds.length - 1];
      if (!r) return;
      setBidRounds({ sid: bidSid, rounds: info.rounds });
      if (r.status === 'open') { watching.current = true; setLastBids(null); return; }
      setLastBids({ sid: bidSid, round: r });
      if (watching.current) { watching.current = false; setReveal(buildReveal(bidSid, r)); } // 締切の瞬間に発表を始める
    }).catch(() => {});
    load();
    const t = setInterval(() => { if (bidStatus === 'bidding' || watching.current) load(); }, 8000);
    return () => { dead = true; clearInterval(t); };
  }, [bidSid, bidStatus]);
  useEffect(() => {
    if (!state) return undefined;
    const n = Number(String(state.pickVersion || '').split(':')[0]) || 0;
    if (n > 0 && picks.length === 0) return undefined; // 指名の一覧が届くまで待つ
    // 1位入札の結果（入札があるセッションの1巡目）は結果発表で出すので、ここでは対象外
    const ok = picks.filter((p) => p.player_name && !(p.round === 1 && state.sessions.find((x) => x.id === p.session_id)?.has_first_round_bid));
    const mx = ok.reduce((m, p) => Math.max(m, p.id), 0);
    if (seenPick.current == null) { seenPick.current = mx; if (mx) { setShown(mx); setPhase('card'); } return undefined; } // 開いた時点の最新の指名を出す
    if (mx > seenPick.current) { // 新しい指名: いったんKBSだけの画面にして、フェードで発表カードへ
      seenPick.current = mx; setPhase('kbs'); setGridPinned(false);
      clearTimeout(introTimer.current); // 状態の更新で取り消されないよう、effectの外のタイマーで持つ
      introTimer.current = setTimeout(() => { setShown(mx); setPhase('card'); }, 2200);
    }
    return undefined;
  }, [picks, state]);
  useEffect(() => { // 発表カードは12秒たつとKBSの画面に戻る
    if (phase !== 'card') return undefined;
    const t = setTimeout(() => setPhase('kbs'), 12000);
    return () => clearTimeout(t);
  }, [phase, shown]);
  useEffect(() => { // 結果発表が終わったら、その時点の一覧を出しっぱなしにする。次の発表が始まるときは隠す
    if (prevReveal.current && !reveal) setGridPinned(true);
    if (reveal) setGridPinned(false);
    prevReveal.current = reveal;
  }, [reveal]);
  useEffect(() => { // 結果発表: カード(8秒) → KBSの画面 → 次のカード … 次のカードの中身は、KBSの画面が完全に出てから差し替える
    if (!reveal) return undefined;
    if (reveal.phase === 'card') {
      const t = setTimeout(() => setReveal((r) => (r && r.idx + 1 < r.items.length ? { ...r, phase: 'kbs', to: r.idx + 1 } : null)), 8000);
      return () => clearTimeout(t);
    }
    const t1 = setTimeout(() => setReveal((r) => (r && r.to != null ? { ...r, idx: r.to, to: null } : r)), 1600); // カードが消えてから差し替え
    const t2 = setTimeout(() => setReveal((r) => (r ? { ...r, phase: 'card' } : r)), 2400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [reveal?.idx, reveal?.phase, reveal?.to, !!reveal]);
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
  const br = bidRounds && bidRounds.sid === cur.id ? bidRounds.rounds : null;
  const gridData = br ? buildGridData(br, cur.order || [], teamById) : null;
  const gridShow = !reveal && !!gridData && (cur.status === 'bidding' || gridPinned);
  // 1位入札の受付中・結果発表中は、1巡目の指名（入札結果）を隠す（一覧が出ている間は隠さない）
  const hideR1 = !!cur.has_first_round_bid && ((cur.status === 'bidding' && !gridData) || !!reveal);
  const makeGridImage = async () => {
    const canvas = document.createElement('canvas');
    drawBidGrid(canvas, { title: gridData.title, cells: gridData.cells });
    const blob = await canvasToBlob(canvas);
    if (gridImg?.url) URL.revokeObjectURL(gridImg.url);
    setGridImg({ url: URL.createObjectURL(blob), blob, name: `1巡目指名_${gridData.final ? '確定' : `第${br.length}回`}.png` });
  };
  const recent = [...picks].filter((p) => p.session_id === cur.id && !(hideR1 && p.round === 1)).sort((a, b) => b.id - a.id).slice(0, 8);
  const next = upcoming(cur, 4);
  // 1回目の入札が終わってから、2回目の入札が締め切られるまでは、1回目の結果を一覧で出しておく
  const shownPick = shown != null ? picks.find((p) => p.id === shown) : null;
  // 指名発表カード: クリックで選んだ指名、なければ直近の指名（パスは除く）
  const headline = {
    active: team ? team.name : '', bidding: '1位入札 受付中', paused: '一時停止中', pending: 'ドラフト開始前', completed: '全指名が終了しました',
  }[cur.status] || '';
  const sub = cur.status === 'active' ? `${cur.current_round}巡目の手番` : cur.status === 'paused' ? `再開すると残り ${fmtRemain(cur.paused_remaining_ms || 0)} から再開します` : '';
  const urgent = remain != null && remain <= 5 * 60 * 1000;
  void tick;

  return (<div className={`live${fs ? ' live-fs-reveal' : ''}`} ref={root}>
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
      const go = (to) => setReveal({ ...reveal, phase: 'kbs', to });
      return (<>
        <div className="lc-bar"><span>1位入札 結果発表（{reveal.idx + 1} / {reveal.items.length}）</span>
          <span>{reveal.idx > 0 && <button className="sub" onClick={() => go(reveal.idx - 1)}>前へ</button>}
            {!last && <button onClick={() => go(reveal.idx + 1)}>次へ</button>}
            <button className="sub" onClick={() => setReveal(null)}>閉じる</button></span></div>
        <div className="live-stage">
          <div className="stage-layer" style={{ opacity: reveal.phase === 'kbs' ? 1 : 0 }}><div className="live-card lc-kbsscreen"><KbsMark className="lc-kbs" /></div></div>
          <div className="stage-layer" style={{ opacity: reveal.phase === 'card' ? 1 : 0 }}>
            <AnnounceCard color={t?.color} short={t?.short_name} team={t?.name} name={it.bid.player_name} pos={it.bid.position} from={TEAMS[it.bid.npb_team_code] || ''} /></div>
        </div>
      </>);
    })()}
    {!reveal && gridData && !gridShow && <div><button className="sub" onClick={() => setGridPinned(true)}>1巡目指名の一覧を見る</button></div>}
    {!reveal && lastBids && lastBids.round.bids?.length > 0 && <div><button className="sub" onClick={() => setReveal(buildReveal(lastBids.sid, lastBids.round))}>1位入札の結果発表を再生</button></div>}
    {fs && !reveal && <div className="live-mini" style={team ? { color: team.color && '#fff' } : {}}>{headline}{sub ? `　${sub}` : ''}{cur.status === 'active' && remain != null ? `　${remain <= 0 ? '時間切れ処理中…' : fmtRemain(remain)}` : ''}</div>}
    {gridShow && (<>
      <div className="lc-bar bg-bar"><span>{gridData.title}</span><span><button onClick={makeGridImage}>画像にする</button>{cur.status !== 'bidding' && <button className="sub" onClick={() => setGridPinned(false)}>閉じる</button>}</span></div>
      <BidGrid data={gridData} />
      {gridImg && (<div className="live-gimg"><div><a href={gridImg.url} download={gridImg.name}><button>画像を保存</button></a><button className="sub" onClick={() => setGridImg(null)}>画像を閉じる</button></div><img src={gridImg.url} alt="1巡目指名の一覧" /></div>)}
    </>)}
    {!reveal && !gridShow && (<div className="live-stage">
      <div className="stage-layer" style={{ opacity: phase === 'kbs' || !shownPick ? 1 : 0 }}><div className="live-card lc-kbsscreen"><KbsMark className="lc-kbs" /></div></div>
      {shownPick && <div className="stage-layer" style={{ opacity: phase === 'card' ? 1 : 0 }}>
        <AnnounceCard color={teamById[shownPick.season_team_id]?.color} short={teamById[shownPick.season_team_id]?.short_name} team={teamById[shownPick.season_team_id]?.name} name={shownPick.player_name} pos={shownPick.position} from={TEAMS[shownPick.npb_team_code] || ''} /></div>}
    </div>)}
    {next.length > 0 && <div className="live-next"><b>次の手番（予定）</b>{next.map((n, i) => (
      <span key={i} className="live-chip" style={{ background: teamById[n.teamId]?.color || '#1d5139' }}>{n.round !== cur.current_round ? `${n.round}巡 ` : ''}{teamById[n.teamId]?.name}</span>))}</div>}
    <div className="live-feed"><b>最近の指名</b>
      {recent.length === 0 && <p style={{ opacity: .7 }}>{hideR1 ? '1位入札の結果は、発表までお待ちください。' : 'まだ指名はありません。'}</p>}
      {recent.map((p) => (<div key={p.id} className="live-pick" style={p.player_name ? { cursor: 'pointer' } : {}} title={p.player_name ? 'クリックで発表カードに表示' : ''} onClick={() => { if (p.player_name) { setShown(p.id); setPhase('card'); } }}>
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
