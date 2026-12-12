import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, posColor, npbStyle } from '../api.js';
import { useDraft } from './useState.js';
import { roleOf } from '../role.js';
import { drawLineup, canvasToBlob } from '../lineupImage.js';
import { BAT_COLS, SP_COLS, RP_COLS, statValues, statYears } from '../statCols.js';

const BATS = Array.from({ length: 9 }, (_, i) => `B${i + 1}`);
const BENCH = Array.from({ length: 4 }, (_, i) => `BE${i + 1}`);
const SPS = Array.from({ length: 6 }, (_, i) => `SP${i + 1}`);
const RPS = Array.from({ length: 6 }, (_, i) => `RP${i + 1}`);
const POS = ['捕', '一', '二', '三', '遊', '左', '中', '右', 'DH'];
const BENCH_POS = ['捕手', '内野', '外野', '代打'];
const DEFAULT_POS = ['捕', '一', '二', '三', '遊', '左', '中', '右', 'DH'];
const FIT = { 捕: '捕手', 一: '内野手', 二: '内野手', 三: '内野手', 遊: '内野手', 左: '外野手', 中: '外野手', 右: '外野手' };
const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };

// mode='view': 全チームの確認と画像出力のみ（スタメンタブ） / mode='edit': ログイン中の自チームの編集（チーム操作ページ）
export default function Lineup({ mode = 'view' }) {
  const editMode = mode === 'edit';
  const { state, picks } = useDraft(editMode ? 60000 : undefined);
  const [players, setPlayers] = useState([]);
  const [rows, setRows] = useState([]);
  const [stats, setStats] = useState({}); // 役割判定・色分け用（昨年度）
  const [dispStats, setDispStats] = useState({}); // 画面と画像に出す成績
  const [statKey, setStatKey] = useState('last');
  const [me, setMe] = useState(null);
  const [sel, setSel] = useState(null);
  const [draft, setDraft] = useState({}); // slot -> {id, pos}
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [failed, setFailed] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [img, setImg] = useState(null); // {url, blob, name}
  const year = state?.season?.year;
  const years = year ? statYears(year) : [];
  const statYear = years.find((y) => y.key === statKey)?.year;

  const loadMe = useCallback(() => api('/api/me').then(setMe).catch(() => setMe({ role: null })), []);
  const loadLineups = useCallback(() => api('/api/lineups').then(setRows).catch(() => {}), []);
  useEffect(() => { loadMe(); loadLineups(); }, [loadMe, loadLineups]);
  useEffect(() => { api('/api/players').then(setPlayers).catch(() => {}); }, [picks.length]);
  const loadStats = (y) => api(`/api/stats?year=${y}`).then((r) => { const m = {}; r.forEach((x) => { m[`${x.player_id}|${x.level}|${x.kind}`] = x.data; }); return m; });
  useEffect(() => { if (year) loadStats(year).then(setStats).catch(() => {}); }, [year]);
  useEffect(() => { if (statYear) loadStats(statYear).then(setDispStats).catch(() => setDispStats({})); }, [statYear]);

  const myId = me?.role === 'team' ? me.team.id : null;
  const teamId = editMode ? myId : (sel ?? myId ?? state?.teams?.[0]?.id ?? null);
  const editable = editMode && myId != null && teamId === myId;

  const roster = useMemo(() => players.filter((p) => p.drafted_by === teamId).map((p) => ({ ...p, role: p.position === '投手' ? roleOf(stats, p.player_id) : '' })), [players, teamId, stats]);
  const byId = useMemo(() => Object.fromEntries(players.map((p) => [p.id, p])), [players]);

  // 保存済みの内容を編集用に読み込む（チームを切り替えた時・保存後）
  // 編集中（未保存）の内容は、再読み込みで上書きしない
  useEffect(() => {
    if (dirtyRef.current) return;
    const d = {};
    rows.filter((r) => r.season_team_id === teamId).forEach((r) => { d[r.slot] = { id: r.season_player_id, pos: r.pos || '' }; });
    setDraft(d);
  }, [rows, teamId]);

  if (!state || !state.season || (editMode && myId == null)) return <p>読み込み中…</p>;
  const team = state.teams.find((t) => t.id === teamId);
  const used = new Set(Object.values(draft).map((v) => v.id));
  const batters = roster.filter((p) => p.position !== '投手');
  const pitchers = roster.filter((p) => p.position === '投手');
  const set = (slot, patch) => { setDraft((d) => ({ ...d, [slot]: { id: null, pos: '', ...d[slot], ...patch } })); setDirty(true); };
  const clear = (slot) => { setDraft((d) => { const n = { ...d }; delete n[slot]; return n; }); setDirty(true); };
  const usedPos = (except) => new Set(BATS.filter((s) => s !== except).map((s) => draft[s]?.pos).filter(Boolean));
  const save = async () => {
    try {
      const items = Object.entries(draft).filter(([, v]) => v.id).map(([slot, v]) => ({ slot, season_player_id: v.id, pos: v.pos || null }));
      await api('/api/lineup', { method: 'PUT', body: { items } });
      // 保存できたことを確認してから、画面の内容を保存済みとして扱う
      const saved = await api('/api/lineups');
      const mine = saved.filter((r) => r.season_team_id === teamId).length;
      if (mine !== items.length) throw new Error(`保存を確認できませんでした（送信${items.length}件・保存${mine}件）。もう一度保存してください`);
      dirtyRef.current = false; setDirty(false); setRows(saved);
      setFailed(false); setMsg(`保存しました（${items.length}枠）`);
    } catch (e) { setFailed(true); setMsg(`保存できませんでした: ${e.message}`); }
  };
  const fitWarn = (slot) => { const v = draft[slot]; const p = v?.id && byId[v.id]; return p && v.pos && FIT[v.pos] && p.position !== FIT[v.pos] ? '適性外' : ''; };

  const opts = (list, slot) => list.filter((p) => !used.has(p.id) || draft[slot]?.id === p.id)
    .map((p) => <option key={p.id} value={p.id}>{p.name}（{p.position}{p.role ? `/${p.role}` : ''}）</option>);
  const picker = (slot, list, withPos, cols, kindArg, blankPos) => {
    const v = draft[slot] || {}; const p = v.id && byId[v.id];
    const kind = kindArg || (withPos ? 'batting' : 'pitching');
    const vals = statValues(cols, p ? dispStats[`${p.player_id}|first|${kind}`] : null);
    const statCells = vals.map((x, i) => <td key={i}>{x}</td>);
    if (!editable) return (<>{withPos && <td>{v.pos || ''}</td>}{blankPos && <td></td>}<td style={p ? { background: posColor(p.position, roleOf(stats, p.player_id)) } : {}}>{p ? p.name : ''}</td><td style={p ? npbStyle(p.npb_team_code) : {}}>{p ? (TEAMS[p.npb_team_code] || '') : ''}</td>{statCells}</>);
    return (<>{blankPos && <td></td>}{withPos && <td><select value={v.pos || ''} onChange={(e) => set(slot, { pos: e.target.value })}><option value="">-</option>
      {(slot.startsWith('BE') ? BENCH_POS : POS.filter((x) => x === v.pos || !usedPos(slot).has(x))).map((x) => <option key={x}>{x}</option>)}</select></td>}
      <td><select value={v.id || ''} onChange={(e) => (e.target.value ? set(slot, { id: Number(e.target.value) }) : clear(slot))}><option value="">（未選択）</option>{opts(list, slot)}</select>
        {withPos && fitWarn(slot) && <span style={{ color: '#c60', marginLeft: 6 }}>{fitWarn(slot)}</span>}</td>
      <td style={p ? npbStyle(p.npb_team_code) : {}}>{p ? (TEAMS[p.npb_team_code] || '') : ''}</td>{statCells}</>);
  };
  // 列幅は表の種類によらず揃える（ラベル・守備・選手・元球団・成績各列）
  const W = { label: 54, pos: 56, name: 200, team: 84, stat: 64 };
  const table = (title, slots, list, withPos, labelOf, cols, kindArg) => { const blank = !withPos && kindArg === 'batting'; const posCol = withPos || blank; return (<div className="card"><h3>{title}</h3><div className="scroll" style={{ border: 0 }}><table className="lt" style={{ tableLayout: 'fixed', width: W.label + (posCol ? W.pos : 0) + W.name + W.team + W.stat * cols.length }}>
    <colgroup><col style={{ width: W.label }} />{posCol && <col style={{ width: W.pos }} />}<col style={{ width: W.name }} /><col style={{ width: W.team }} />{cols.map(([l]) => <col key={l} style={{ width: W.stat }} />)}</colgroup>
    <thead><tr><th></th>{posCol && <th>{withPos ? (slots[0]?.startsWith('BE') ? '役割' : '守備') : ''}</th>}<th>選手</th><th>元球団</th>{cols.map(([l]) => <th key={l}>{l}</th>)}</tr></thead>
    <tbody>{slots.map((s) => (<tr key={s}><td>{labelOf(s)}</td>{picker(s, list, withPos, cols, kindArg, blank)}</tr>))}</tbody></table></div></div>); };
  const makeImage = async () => {
    const nm = (id) => byId[id]?.name || '';
    const tm = (id) => TEAMS[byId[id]?.npb_team_code] || '';
    const slot = (s) => draft[s]?.id;
    const canvas = document.createElement('canvas');
    const st = (id, kind, cols) => statValues(cols, id ? dispStats[`${byId[id]?.player_id}|first|${kind}`] : null);
    const lbl = years.find((y) => y.key === statKey)?.label;
    drawLineup(canvas, {
      statLabel: lbl, batHead: BAT_COLS.map((c) => c[0]), spHead: SP_COLS.map((c) => c[0]), rpHead: RP_COLS.map((c) => c[0]),
      title: state.season.name, teamName: team?.name, owner: team?.owner_name, color: team?.color,
      bench: BENCH.map((s, i) => ({ label: `控え${i + 1}`, pos: draft[s]?.pos || '', name: nm(slot(s)), team: tm(slot(s)), stats: st(slot(s), 'batting', BAT_COLS) })),
      bats: BATS.map((s, i) => ({ no: i + 1, pos: draft[s]?.pos || '', name: nm(slot(s)), team: tm(slot(s)), stats: st(slot(s), 'batting', BAT_COLS) })),
      sps: SPS.map((s, i) => ({ label: `先発${i + 1}`, name: nm(slot(s)), team: tm(slot(s)), stats: st(slot(s), 'pitching', SP_COLS) })),
      rps: RPS.map((s, i) => ({ label: `中継ぎ${i + 1}`, name: nm(slot(s)), team: tm(slot(s)), stats: st(slot(s), 'pitching', RP_COLS) })),
      cl: { name: nm(slot('CL')), team: tm(slot('CL')), stats: st(slot('CL'), 'pitching', RP_COLS) },
      footer: `KBS再分配ドラフト ${state.season.year}　${new Date().toLocaleDateString('ja-JP')}`,
    });
    const blob = await canvasToBlob(canvas);
    if (img?.url) URL.revokeObjectURL(img.url);
    setImg({ url: URL.createObjectURL(blob), blob, name: `${team?.name || 'team'}_スタメン.png` });
  };
  const canShare = img && typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [new File([img.blob], img.name, { type: 'image/png' })] });
  const share = async () => { try { await navigator.share({ files: [new File([img.blob], img.name, { type: 'image/png' })], title: `${team?.name} スタメン` }); } catch { /* キャンセル */ } };
  const unfilled = BATS.filter((s) => !draft[s]?.id || !draft[s]?.pos).length;

  return (<>
    <div className="row"><h3 style={{ margin: 0 }}>{editMode ? 'スタメン・投手陣を編集' : 'スタメン・投手陣'}</h3>
      {!editMode && <select value={teamId ?? ''} onChange={(e) => { setSel(Number(e.target.value)); setMsg(''); }}>
        {state.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.id === myId ? '（あなた）' : ''}</option>)}</select>}
      {editable && <><button disabled={!dirty} onClick={save}>保存</button>{dirty && <span className="err">未保存の変更があります</span>}</>}
      {!editMode && <button className="sub" disabled={!used.size} onClick={makeImage}>画像にする</button>}
      <select value={statKey} onChange={(e) => setStatKey(e.target.value)} title="表示する成績">{years.map((y) => <option key={y.key} value={y.key}>{y.label}</option>)}</select>
      {msg && <span className={failed ? 'err' : 'ok'} style={failed ? { fontWeight: 700 } : {}}>{msg}</span>}</div>
    {Object.keys(dispStats).length === 0 && <p style={{ fontSize: 13, color: '#b3261e' }}>{statKey === 'now' ? `${statYear}年のシーズン成績はまだ取り込まれていません。` : `${statYear}年の成績が未取込です（管理画面の「成績データ取込」）。`}</p>}
    {img && (<div className="card"><div className="row"><a href={img.url} download={img.name}><button>画像を保存</button></a>{canShare && <button onClick={share}>共有（LINE・Discordなど）</button>}<button className="sub" onClick={() => setImg(null)}>閉じる</button></div>
      <p style={{ fontSize: 12 }}>スマホでは、画像を長押しして保存もできます。</p><img src={img.url} alt="スタメン画像" style={{ maxWidth: '100%', width: 540 }} /></div>)}
    {!editMode && <p style={{ fontSize: 13 }}>確認と画像の出力ができます。編集は「チーム操作」ページから、自分のチームにログインして行います。</p>}
    {editable && !roster.length && <p>まだ指名した選手がいません。</p>}
    <p style={{ fontSize: 13 }}>{team?.name}: 指名選手 {roster.length}人（野手 {batters.length} / 投手 {pitchers.length}）{editable && unfilled > 0 ? ` ／ 打順は残り${unfilled}枠` : ''}</p>
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <div>
        {table('打順', BATS, batters, true, (s) => `${s.slice(1)}番`, BAT_COLS)}
        {table('ベンチ入り（野手の控え）', BENCH, batters, true, (s) => `控え${s.slice(2)}`, BAT_COLS, 'batting')}
      </div>
      <div>
        {table('先発ローテーション', SPS, pitchers, false, (s) => `先発${s.slice(2)}`, SP_COLS)}
        {table('中継ぎ', RPS, pitchers, false, (s) => `中継ぎ${s.slice(2)}`, RP_COLS)}
        {table('抑え', ['CL'], pitchers, false, () => '抑え', RP_COLS)}
      </div>
    </div>
    {editable && <p style={{ fontSize: 12 }}>野手は打順1〜9に守備位置(捕・一・二・三・遊・左・中・右・DH)を1つずつ割り当てます。守備位置は選手の登録ポジション(捕手/内野手/外野手)と合わないと「適性外」と出ますが、保存はできます。ベンチ入りには、打順に入れていない野手を4人まで選べます。</p>}
  </>);
}
