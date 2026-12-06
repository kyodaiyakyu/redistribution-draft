import React, { useEffect, useMemo, useState } from 'react';
import { api, posColor, npbStyle } from '../api.js';
import { ROLES, roleOf } from '../role.js';
import { opsOf } from '../statCols.js';

const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const STATUS = { active: '現役', mlb: 'MLB', retired: '引退', other: 'その他' };
// 標準の表示項目
const BAT = ['試合', '打席', '打数', '安打', '本塁打', '打点', '盗塁', '四球', '三振', '打率', '出塁率', '長打率'];
const PIT = ['登板', '勝利', '敗北', 'セーブ', 'ホールド', '投球回', '三振', '四球', '自責点', '防御率'];
// 選べる項目の一覧（この順に並ぶ）。取込データにこの一覧にない項目があれば、その後ろに足す。OPSは出塁率+長打率から計算
const BAT_ALL = ['試合', '打席', '打数', '得点', '安打', '二塁打', '三塁打', '本塁打', '塁打', '打点', '盗塁', '盗塁刺', '犠打', '犠飛', '四球', '故意四', '死球', '三振', '併殺打', '打率', '出塁率', '長打率', 'OPS',
  'BB%', 'K%', 'BB/K', 'ISO', 'BABIP', 'Spd', 'wOBA', 'wRC', 'wRAA', 'wRC+', 'UBR', 'wSB', 'WAR', 'Batting', 'Base Running', 'Fielding', 'Positional', 'Offense', 'Defense', 'Replacement', 'RAR',
  'O-Swing%', 'Z-Swing%', 'Swing%', 'O-Contact%', 'Z-Contact%', 'Contact%', 'Zone%', 'F-Strike%', 'Whiff%', 'Put Away%', 'SwStr%', 'CStr%', 'CSW%',
  'wFA', 'wFT', 'wSL', 'wCT', 'wCB', 'wCH', 'wSF', 'wSI', 'wSP', 'wFA/C', 'wFT/C', 'wSL/C', 'wCT/C', 'wCB/C', 'wCH/C', 'wSF/C', 'wSI/C', 'wSP/C',
  'Inn', 'ARM', 'DPR', 'RngR', 'rSB', 'rBlk', 'ErrR', 'UZR', '1000', '1200'];
const PIT_ALL = ['登板', '先発', '勝利', '敗北', 'セーブ', 'ホールド', '完投', '完封', '投球回', '打者', '安打', '本塁打', '四球', '故意四', '死球', '三振', '暴投', 'ボーク', '失点', '自責点', '防御率', '勝率',
  '被打率', 'WHIP', 'K%', 'BB%', 'K-BB%', 'HR%', 'LOB%', 'DER', 'FIP', 'xFIP', 'tRA', 'RA', 'R-F', 'RA-', 'FIP-', 'xFIP-', 'WAR', 'WAR v1', 'SP IP', 'RP IP', 'SP RAR', 'RP RAR',
  'GB/FB', 'LD%', 'GB%', 'FB%', 'IFFB%', 'HR/FB', 'RS', 'RS/9', 'Strikes', 'Balls', 'Pitches', 'Pull%', 'Cent%', 'Oppo%', 'Soft%', 'Mid%', 'Hard%',
  'FA%', 'FT%', 'SL%', 'CT%', 'CB%', 'CH%', 'SF%', 'SI%', 'SP%', 'XX%', 'FAv', 'FTv', 'SLv', 'CTv', 'CBv', 'CHv', 'SFv', 'SIv', 'SPv', 'XXv'];
const loadCols = (kind) => { try { const v = JSON.parse(localStorage.getItem(`kbs_player_cols_${kind}`) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; } };
const saveCols = (kind, v) => { try { v ? localStorage.setItem(`kbs_player_cols_${kind}`, JSON.stringify(v)) : localStorage.removeItem(`kbs_player_cols_${kind}`); } catch { /* 保存できなくても動く */ } };
const ipNum = (v) => { const m = /^(\d+)(?:\.([012]))?$/.exec(String(v ?? '').trim()); return m ? Number(m[1]) + Number(m[2] || 0) / 3 : null; };
const sortVal = (v, key) => {
  if (key === '投球回') { const n = ipNum(v); return n == null ? -Infinity : n; } if (v == null || v === '' || v === '-') return -Infinity; const n = parseFloat(String(v).replace(/,/g, '')); return Number.isNaN(n) ? -Infinity : n; };

export default function Players() {
  const [list, setList] = useState(null);
  const [stats, setStats] = useState({});
  const [year, setYear] = useState(null);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(false);
  const [team, setTeam] = useState('');
  const [cls, setCls] = useState('');
  const [pool, setPool] = useState('');
  const [tab, setTab] = useState('pitcher'); // pitcher / batter
  const [level, setLevel] = useState('first');
  const [role, setRole] = useState('');
  const [sort, setSort] = useState({ key: 'salary', dir: -1 });
  const [pick, setPick] = useState({ pitching: loadCols('pitching'), batting: loadCols('batting') }); // 選んだ表示項目（nullは標準）
  const [panel, setPanel] = useState(false);
  const [minAmt, setMinAmt] = useState({ pitcher: '', batter: '' }); // 打席数・投球回の下限（空欄は絞り込まない）
  useEffect(() => { setSort({ key: 'salary', dir: -1 }); }, [tab]); // 投手と野手で項目が違うので、切り替えたら年俸順に戻す

  useEffect(() => {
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
  const rows = useMemo(() => {
    if (!list) return [];
    const isP = (p) => p.position === '投手';
    const minN = (tab === 'pitcher' ? ipNum(minAmt[tab]) : parseFloat(minAmt[tab])) || 0; // 投球回の下限も「99.2＝99回2/3」として読む
    const amount = (d) => (tab === 'pitcher' ? ipNum(d?.['投球回']) : parseFloat(d?.['打席'])) ?? -1;
    const nq = q.replace(/\s/g, '');
    let r = list.filter((p) => (tab === 'pitcher' ? isP(p) : !isP(p)) && (!only || !p.drafted_by) && (!nq || p.name.replace(/\s/g, '').includes(nq))
      && (!team || p.npb_team_code === team) && (!cls || p.roster_class === cls) && (!pool || p.pool === pool)
      && (tab !== 'pitcher' || !role || roleOf(stats, p.player_id) === role)
      && (!minN || amount(stats[`${p.player_id}|${level}|${kind}`]) >= minN));
    const get = (p) => (sort.key === 'salary' ? p.salary : sort.key === 'name' ? p.name : sort.key === 'role' ? ROLES.indexOf(roleOf(stats, p.player_id)) : sortVal(sort.key === 'OPS' ? opsOf(stats[`${p.player_id}|${level}|${kind}`]) : stats[`${p.player_id}|${level}|${kind}`]?.[sort.key], sort.key));
    r = [...r].sort((a, b) => { const x = get(a), y = get(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
    return r;
  }, [list, tab, only, q, team, cls, pool, sort, stats, level, kind, role, minAmt]);

  if (!list) return <p>読み込み中…</p>;
  const th = (key, label) => (<th key={key} style={{ cursor: 'pointer' }} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : -1 }))}>{label}{sort.key === key ? (sort.dir < 0 ? ' ▼' : ' ▲') : ''}</th>);
  const hasStats = Object.keys(stats).length > 0;
  return (<>
    <div className="row">
      <button className={tab === 'pitcher' ? '' : 'sub'} onClick={() => setTab('pitcher')}>投手</button>
      <button className={tab === 'batter' ? '' : 'sub'} onClick={() => setTab('batter')}>野手</button>
      <span>成績:</span>
      <select value={level} onChange={(e) => setLevel(e.target.value)}><option value="first">{year}年 1軍</option><option value="farm">{year}年 ファーム</option></select>
      <input placeholder="選手名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">全球団</option>{Object.entries(TEAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">支配下+育成</option><option value="shihaka">支配下</option><option value="ikusei">育成</option></select>
      <select value={pool} onChange={(e) => setPool(e.target.value)}><option value="">再分配+新加入</option><option value="redistribution">再分配</option><option value="newcomer">新加入</option></select>
      {tab === 'pitcher' && <select value={role} onChange={(e) => setRole(e.target.value)}><option value="">先発+中継ぎ+抑え</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>}
      <label><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> 未指名のみ</label>
      <label>{tab === 'pitcher' ? '投球回' : '打席'}が <input type="number" min="0" inputMode="numeric" style={{ width: 70 }} value={minAmt[tab]} onChange={(e) => setMinAmt((m) => ({ ...m, [tab]: e.target.value }))} placeholder="0" /> 以上</label>
      <label>並べ替え: <select value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: -1 })}>
        <option value="salary">年俸</option>
        <option value={tab === 'pitcher' ? '投球回' : '打席'}>{tab === 'pitcher' ? 'イニング数（投球回）' : '打席数'}</option>
        <option value="name">名前</option>
        {avail.filter((c) => c !== (tab === 'pitcher' ? '投球回' : '打席')).map((c) => <option key={c} value={c}>{c}</option>)}
      </select></label>
      <button className="sub" onClick={() => setSort((x) => ({ ...x, dir: -x.dir }))} aria-label="昇順・降順を切り替え">{sort.dir < 0 ? '多い順 ▼' : '少ない順 ▲'}</button>
      <b>{rows.length}名</b>
      <button className="sub" aria-expanded={panel} onClick={() => setPanel((v) => !v)}>表示する成績 ({cols.length})</button>
    </div>
    {panel && (<div className="card" style={{ marginBottom: 10 }}>
      <div className="row" style={{ marginBottom: 6 }}>
        <b>{tab === 'pitcher' ? '投手' : '野手'}の表示する成績</b>
        <button className="sub" onClick={() => setCols(avail)}>すべて選ぶ</button>
        <button className="sub" onClick={() => setCols([])}>すべて外す</button>
        <button className="sub" onClick={() => { setPick((p) => ({ ...p, [kind]: null })); saveCols(kind, null); }}>標準に戻す</button>
        <button className="sub" onClick={() => setPanel(false)}>閉じる</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', maxHeight: '40vh', overflowY: 'auto' }}>
        {avail.map((c) => (<label key={c} style={{ whiteSpace: 'nowrap' }}><input type="checkbox" checked={cols.includes(c)} onChange={() => toggle(c)} /> {c}</label>))}
      </div>
      <p style={{ margin: '8px 0 0', fontSize: 12, color: '#666' }}>この端末に保存されます。投手と野手で別々に選べます。英字の項目はExcel（会誌用）の名称のままです。%の項目は百分率です。</p>
    </div>)}
    {!hasStats && <p className="err">成績データが未取込です（管理画面の「成績データ取込」）。</p>}
    <div className="scroll" style={{ maxHeight: '75vh' }}><table><thead><tr>
      {th('name', '選手')}<th>元球団</th><th>区分</th><th>守備</th>{tab === 'pitcher' && th('role', '役割(推定)')}{th('salary', '年俸(万)')}<th>状態</th><th>指名</th>
      {cols.map((c) => th(c, c))}</tr></thead>
      <tbody>{rows.map((p) => { const s = stats[`${p.player_id}|${level}|${kind}`]; return (<tr key={p.id}>
        <td style={pc(p)}>{p.name}</td><td style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code] || p.npb_team_code || ''}</td><td>{p.pool === 'newcomer' ? '新加入' : '再分配'}/{p.roster_class === 'ikusei' ? '育成' : '支配下'}</td>
        <td>{p.position}</td>{tab === 'pitcher' && <td>{roleOf(stats, p.player_id)}</td>}<td>{p.salary}</td><td>{STATUS[p.status] || p.status}</td><td>{p.drafted_by ? '済' : ''}</td>
        {cols.map((c) => <td key={c}>{c === 'OPS' ? (s ? opsOf(s) : '') : (s?.[c] ?? '')}</td>)}</tr>); })}</tbody></table></div>
  </>);
}
