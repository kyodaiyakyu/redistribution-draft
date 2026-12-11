import React, { useEffect, useMemo, useState } from 'react';
import { api, posColor, npbStyle } from '../api.js';
import { ROLES, roleOf } from '../role.js';
import { opsOf } from '../statCols.js';

export const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const STATUS = { active: '現役', mlb: 'MLB', retired: '引退', other: 'その他' };
// 標準の表示項目
const BAT = ['試合', '打席', '打数', '安打', '本塁打', '打点', '盗塁', '四球', '三振', '打率', '出塁率', '長打率'];
const PIT = ['登板', '勝利', '敗北', 'セーブ', 'ホールド', '投球回', '三振', '四球', '自責点', '防御率'];
// 選べる項目の一覧（この順に並ぶ）。取込データにこの一覧にない項目があれば、その後ろに足す。OPSは出塁率+長打率から計算
const BAT_GROUPS = [
  ['基本', ['試合', '打席', '打数', '得点', '安打', '二塁打', '三塁打', '本塁打', '塁打', '打点', '盗塁', '盗塁刺', '犠打', '犠飛', '四球', '故意四', '死球', '三振', '併殺打']],
  ['打率・出塁', ['打率', '出塁率', '長打率', 'OPS', 'BB%', 'K%', 'BB/K', 'ISO', 'BABIP', 'Spd']],
  ['総合指標・WAR', ['wOBA', 'wRC', 'wRAA', 'wRC+', 'UBR', 'wSB', 'WAR', 'Batting', 'Base Running', 'Fielding', 'Positional', 'Offense', 'Defense', 'Replacement', 'RAR']],
  ['選球眼・コンタクト', ['O-Swing%', 'Z-Swing%', 'Swing%', 'O-Contact%', 'Z-Contact%', 'Contact%', 'Zone%', 'F-Strike%', 'Whiff%', 'Put Away%', 'SwStr%', 'CStr%', 'CSW%']],
  ['球種別の得点価値', ['wFA', 'wFT', 'wSL', 'wCT', 'wCB', 'wCH', 'wSF', 'wSI', 'wSP', 'wFA/C', 'wFT/C', 'wSL/C', 'wCT/C', 'wCB/C', 'wCH/C', 'wSF/C', 'wSI/C', 'wSP/C']],
  ['守備', ['Inn', 'ARM', 'DPR', 'RngR', 'rSB', 'rBlk', 'ErrR', 'UZR', '1000', '1200']],
];
const PIT_GROUPS = [
  ['基本', ['登板', '先発', '勝利', '敗北', 'セーブ', 'ホールド', '完投', '完封', '投球回', '打者', '安打', '本塁打', '四球', '故意四', '死球', '三振', '暴投', 'ボーク', '失点', '自責点']],
  ['防御率・総合指標', ['防御率', '勝率', '被打率', 'WHIP', 'K%', 'BB%', 'K-BB%', 'HR%', 'LOB%', 'DER', 'FIP', 'xFIP', 'tRA', 'RA', 'R-F', 'RA-', 'FIP-', 'xFIP-', 'WAR', 'WAR v1', 'SP IP', 'RP IP', 'SP RAR', 'RP RAR']],
  ['打球・投球数', ['GB/FB', 'LD%', 'GB%', 'FB%', 'IFFB%', 'HR/FB', 'RS', 'RS/9', 'Strikes', 'Balls', 'Pitches', 'Pull%', 'Cent%', 'Oppo%', 'Soft%', 'Mid%', 'Hard%']],
  ['球種の割合・球速', ['FA%', 'FT%', 'SL%', 'CT%', 'CB%', 'CH%', 'SF%', 'SI%', 'SP%', 'XX%', 'FAv', 'FTv', 'SLv', 'CTv', 'CBv', 'CHv', 'SFv', 'SIv', 'SPv', 'XXv']],
];
const BAT_ALL = BAT_GROUPS.flatMap(([, l]) => l);
const PIT_ALL = PIT_GROUPS.flatMap(([, l]) => l);
const loadCols = (kind) => { try { const v = JSON.parse(localStorage.getItem(`kbs_player_cols_${kind}`) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; } };
const saveCols = (kind, v) => { try { v ? localStorage.setItem(`kbs_player_cols_${kind}`, JSON.stringify(v)) : localStorage.removeItem(`kbs_player_cols_${kind}`); } catch { /* 保存できなくても動く */ } };
const ipNum = (v) => { const m = /^(\d+)(?:\.([012]))?$/.exec(String(v ?? '').trim()); return m ? Number(m[1]) + Number(m[2] || 0) / 3 : null; };
const sortVal = (v, key) => {
  if (key === '投球回') { const n = ipNum(v); return n == null ? -Infinity : n; } if (v == null || v === '' || v === '-') return -Infinity; const n = parseFloat(String(v).replace(/,/g, '')); return Number.isNaN(n) ? -Infinity : n; };


/** 下限・上限を動かす2つつまみのスライダー（つまみは重ならない） */
function RangeSlider({ label, unit, max, step, value, onChange, onReset, active }) {
  const [lo, hi] = [Math.min(value[0], max), Math.min(value[1], max)];
  const pct = (v) => (max ? (v / max) * 100 : 0);
  return (
    <div className="rs">
      <div className="rs-head">
        <span>{label}</span>
        <b>{hi >= max ? `${lo}${unit} 以上` : `${lo} 〜 ${hi}${unit}`}</b>
        <button type="button" className="sub rs-reset" onClick={onReset} disabled={!active}>解除</button>
      </div>
      <div className="rs-track">
        <div className="rs-bar" style={{ left: `${pct(lo)}%`, right: `${100 - pct(hi)}%` }} />
        <input type="range" aria-label={`${label}の下限`} min={0} max={max} step={step} value={lo} onChange={(e) => onChange([Math.min(Number(e.target.value), hi), hi])} />
        <input type="range" aria-label={`${label}の上限`} min={0} max={max} step={step} value={hi} onChange={(e) => onChange([lo, Math.max(Number(e.target.value), lo)])} />
      </div>
      <div className="rs-scale"><span>0</span><span>{max}</span></div>
    </div>
  );
}

/** 選手の絞り込み・成績表示つき一覧。チーム操作画面にも埋め込める（list/stats/yearを渡すと自分では読み込まない。lockPool/lockClsで対象を固定、actionsで操作ボタンの列を足す） */
export function PlayerBrowser({ list: listP, stats: statsP, year: yearP, lockPool, lockCls, defaultOnly, actions, maxHeight = '75vh' }) {
  const [listS, setList] = useState(null);
  const [statsS, setStats] = useState({});
  const list = listP ?? listS;
  const stats = statsP ?? statsS;
  const [yearS, setYear] = useState(null);
  const year = yearP ?? yearS;
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(!!defaultOnly);
  const [team, setTeam] = useState('');
  const [cls0, setCls] = useState('');
  const [pool0, setPool] = useState('');
  const [tab, setTab] = useState('pitcher'); // pitcher / batter
  const [level, setLevel] = useState('first');
  const [role, setRole] = useState('');
  const [bpos, setBpos] = useState(''); // 野手の守備位置
  const [sort, setSort] = useState({ key: 'salary', dir: -1 });
  const [pick, setPick] = useState({ pitching: loadCols('pitching'), batting: loadCols('batting') }); // 選んだ表示項目（nullは標準）
  const [panel, setPanel] = useState(false);
  const poolX = lockPool || pool0; const clsX = lockCls || cls0;
  const [range, setRange] = useState({ pitcher: null, batter: null }); // 打席数・投球回のスライダー範囲 [下限, 上限]（nullは絞り込まない）
  useEffect(() => { setSort({ key: 'salary', dir: -1 }); }, [tab]); // 投手と野手で項目が違うので、切り替えたら年俸順に戻す

  useEffect(() => {
    if (listP) return undefined;
    (async () => {
      try {
        const [pl, st] = await Promise.all([api('/api/players'), api('/api/state')]);
        setList(pl);
        const y = st.season?.year;
        setYear(y);
        if (y) {
          const rows = await api(`/api/stats?year=${y}`);
          const m = {};
          rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; });
          setStats(m);
        }
      } catch { setList([]); }
    })();
  }, []);

  const pc = (p) => ({ background: posColor(p.position, roleOf(stats, p.player_id)) });
  const kind = tab === 'pitcher' ? 'pitching' : 'batting';
  const std = tab === 'pitcher' ? PIT : BAT;
  // 選べる項目: 一覧の順 + 一覧にないがデータにある項目（取込元によって増える）
  const avail = useMemo(() => {
    const present = new Set();
    for (const [k, d] of Object.entries(stats)) if (k.endsWith(`|${kind}`) && d) Object.keys(d).forEach((x) => present.add(x));
    const base = tab === 'pitcher' ? PIT_ALL : BAT_ALL; // 一覧の項目はすべて選べる（データが無い項目は空欄）
    const known = new Set([...BAT_ALL, ...PIT_ALL]);
    const extra = [...present].filter((c) => !known.has(c));
    return [...base, ...extra];
  }, [stats, kind, tab]);
  const cols = (pick[kind] || std).filter((c) => avail.includes(c));
  const setCols = (v) => { setPick((p) => ({ ...p, [kind]: v })); saveCols(kind, v); };
  const toggle = (c) => { const cur = pick[kind] || std; setCols(avail.filter((x) => (x === c ? !cur.includes(x) : cur.includes(x)))); };
  // スライダーの最大値: 選んだ成績の最大の打席数／投球回（打席は10、投球回は5きざみで切り上げ）
  const step = tab === 'pitcher' ? 5 : 10;
  const dataMax = useMemo(() => {
    let m = 0;
    for (const [k, d] of Object.entries(stats)) {
      if (!k.endsWith(`|${level}|${kind}`) || !d) continue;
      const v = tab === 'pitcher' ? ipNum(d['投球回']) : parseFloat(d['打席']);
      if (v != null && !Number.isNaN(v) && v > m) m = v;
    }
    return Math.max(step, Math.ceil(m / step) * step);
  }, [stats, level, kind, tab, step]);
  const rows = useMemo(() => {
    if (!list) return [];
    const isP = (p) => p.position === '投手';
    const rg = range[tab];
    const act = !!rg && (rg[0] > 0 || rg[1] < dataMax);
    const amount = (d) => (tab === 'pitcher' ? ipNum(d?.['投球回']) : parseFloat(d?.['打席']));
    const inRange = (d) => { const v = amount(d); return v != null && !Number.isNaN(v) && v >= rg[0] && (rg[1] >= dataMax || v <= rg[1]); };
    const nq = q.replace(/\s/g, '');
    let r = list.filter((p) => (tab === 'pitcher' ? isP(p) : !isP(p)) && (!only || !p.drafted_by) && (!nq || p.name.replace(/\s/g, '').includes(nq))
      && (!team || p.npb_team_code === team) && (!clsX || p.roster_class === clsX) && (!poolX || p.pool === poolX)
      && (tab !== 'pitcher' || !role || roleOf(stats, p.player_id) === role)
      && (tab !== 'batter' || !bpos || p.position === bpos)
      && (!act || inRange(stats[`${p.player_id}|${level}|${kind}`])));
    const get = (p) => (sort.key === 'salary' ? p.salary : sort.key === 'name' ? p.name : sort.key === 'role' ? ROLES.indexOf(roleOf(stats, p.player_id)) : sortVal(sort.key === 'OPS' ? opsOf(stats[`${p.player_id}|${level}|${kind}`]) : stats[`${p.player_id}|${level}|${kind}`]?.[sort.key], sort.key));
    r = [...r].sort((a, b) => { const x = get(a), y = get(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
    return r;
  }, [list, tab, only, q, team, clsX, poolX, sort, stats, level, kind, role, bpos, range, dataMax]);

  if (!list) return <p>読み込み中…</p>;
  const th = (key, label) => (<th key={key} style={{ cursor: 'pointer' }} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : -1 }))}>{label}{sort.key === key ? (sort.dir < 0 ? ' ▼' : ' ▲') : ''}</th>);
  const hasStats = Object.keys(stats).length > 0;
  return (<>
    <div className="pf">
      <div className="pf-top">
        <div className="seg" role="tablist" aria-label="投手・野手">
          <button role="tab" aria-selected={tab === 'pitcher'} className={tab === 'pitcher' ? 'on' : ''} onClick={() => setTab('pitcher')}>投手</button>
          <button role="tab" aria-selected={tab === 'batter'} className={tab === 'batter' ? 'on' : ''} onClick={() => setTab('batter')}>野手</button>
        </div>
        <select aria-label="成績の年度・区分" value={level} onChange={(e) => setLevel(e.target.value)}><option value="first">{year}年 1軍の成績</option><option value="farm">{year}年 ファームの成績</option></select>
      </div>
      <input className="pf-search" type="search" placeholder="選手名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pf-grid">
        <select aria-label="球団" value={team} onChange={(e) => setTeam(e.target.value)}><option value="">全球団</option>{Object.entries(TEAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {!lockCls && <select aria-label="支配下・育成" value={cls0} onChange={(e) => setCls(e.target.value)}><option value="">支配下+育成</option><option value="shihaka">支配下</option><option value="ikusei">育成</option></select>}
        {!lockPool && <select aria-label="再分配・新加入" value={pool0} onChange={(e) => setPool(e.target.value)}><option value="">再分配+新加入</option><option value="redistribution">再分配</option><option value="newcomer">新加入</option></select>}
        {tab === 'pitcher' ? <select aria-label="役割" value={role} onChange={(e) => setRole(e.target.value)}><option value="">先発+中継ぎ+抑え</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select> : <select aria-label="ポジション" value={bpos} onChange={(e) => setBpos(e.target.value)}><option value="">全ポジション</option>{['捕手', '内野手', '外野手'].map((x) => <option key={x}>{x}</option>)}</select>}
      </div>
      <label className="pf-check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> 未指名のみ表示</label>
      <RangeSlider label={tab === 'pitcher' ? '投球回' : '打席数'} unit={tab === 'pitcher' ? '回' : '打席'} max={dataMax} step={step} value={range[tab] || [0, dataMax]}
        onChange={(v) => setRange((r) => ({ ...r, [tab]: v }))} onReset={() => setRange((r) => ({ ...r, [tab]: null }))} active={!!range[tab] && (range[tab][0] > 0 || range[tab][1] < dataMax)} />
      <div className="pf-bottom">
        <label className="pf-sort">並べ替え
          <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: -1 })}>
            <option value="salary">年俸</option>
            <option value={tab === 'pitcher' ? '投球回' : '打席'}>{tab === 'pitcher' ? 'イニング数（投球回）' : '打席数'}</option>
            <option value="name">名前</option>
            {avail.filter((c) => c !== (tab === 'pitcher' ? '投球回' : '打席')).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <button className="sub" onClick={() => setSort((x) => ({ ...x, dir: -x.dir }))} aria-label="昇順・降順を切り替え">{sort.dir < 0 ? '多い順 ▼' : '少ない順 ▲'}</button>
        <span className="pf-count"><b>{rows.length}</b>名</span>
        <button className="sub" aria-expanded={panel} onClick={() => setPanel((v) => !v)}>表示する成績 ({cols.length})</button>
      </div>
    </div>
    {panel && (<div className="cp" role="region" aria-label="表示する成績の選択">
      <div className="cp-head">
        <div><b>{tab === 'pitcher' ? '投手' : '野手'}の表示する成績</b><span className="cp-n">{cols.length}項目を表示中</span></div>
        <div className="cp-acts">
          <button className="sub" onClick={() => { setPick((p) => ({ ...p, [kind]: null })); saveCols(kind, null); }}>標準に戻す</button>
          <button className="sub" onClick={() => setCols(avail)}>すべて選ぶ</button>
          <button className="sub" onClick={() => setCols([])}>すべて外す</button>
          <button onClick={() => setPanel(false)}>閉じる</button>
        </div>
      </div>
      <div className="cp-body">
        {[...(tab === 'pitcher' ? PIT_GROUPS : BAT_GROUPS), ...(avail.some((c) => !(tab === 'pitcher' ? PIT_ALL : BAT_ALL).includes(c)) ? [['その他', avail.filter((c) => !(tab === 'pitcher' ? PIT_ALL : BAT_ALL).includes(c))]] : [])].map(([title, items]) => {
          const on = items.filter((c) => cols.includes(c)).length;
          const setGroup = (check) => setCols(avail.filter((x) => (items.includes(x) ? check : cols.includes(x))));
          return (<section key={title} className="cp-grp">
            <div className="cp-gh"><b>{title}</b><span>{on}/{items.length}</span>
              <button className="sub" onClick={() => setGroup(on < items.length)}>{on < items.length ? 'すべて選ぶ' : 'すべて外す'}</button></div>
            <div className="cp-chips">{items.map((c) => (<button key={c} type="button" className={cols.includes(c) ? 'chip on' : 'chip'} aria-pressed={cols.includes(c)} onClick={() => toggle(c)}>{c}</button>))}</div>
          </section>);
        })}
      </div>
      <p className="cp-note">この端末に保存されます。投手と野手で別々に選べます。英字の項目はExcel（会誌用）の名称のままで、%の項目は百分率です。</p>
    </div>)}
    {!hasStats && <p className="err">成績データが未取込です（管理画面の「成績データ取込」）。</p>}
    <div className="scroll" style={{ maxHeight }}><table><thead><tr>
      {th('name', '選手')}{actions && <th>操作</th>}<th>元球団</th><th>区分</th><th>守備</th>{tab === 'pitcher' && th('role', '役割(推定)')}{th('salary', '年俸(万)')}<th>状態</th><th>指名</th>
      {cols.map((c) => th(c, c))}</tr></thead>
      <tbody>{rows.map((p) => { const s = stats[`${p.player_id}|${level}|${kind}`]; return (<tr key={p.id}>
        <td style={pc(p)}>{p.name}</td>{actions && <td><div className="row" style={{ flexWrap: 'nowrap' }}>{actions(p)}</div></td>}<td style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code] || p.npb_team_code || ''}</td><td>{p.pool === 'newcomer' ? '新加入' : '再分配'}/{p.roster_class === 'ikusei' ? '育成' : '支配下'}</td>
        <td>{p.position}</td>{tab === 'pitcher' && <td>{roleOf(stats, p.player_id)}</td>}<td>{p.salary}</td><td>{STATUS[p.status] || p.status}</td><td>{p.drafted_by ? '済' : ''}</td>
        {cols.map((c) => <td key={c}>{c === 'OPS' ? (s ? opsOf(s) : '') : (s?.[c] ?? '')}</td>)}</tr>); })}</tbody></table></div>
  </>);
}

export default function Players() { return <PlayerBrowser />; }
