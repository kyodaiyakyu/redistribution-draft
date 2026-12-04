import React, { useEffect, useState } from 'react';
import { api, posColor } from '../api.js';

const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const STATUS = { active: '現役', mlb: 'MLB', retired: '引退', other: 'その他' };

export default function Players() {
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState(false);
  const [team, setTeam] = useState('');
  const [cls, setCls] = useState('');
  const [pos, setPos] = useState('');
  const [pool, setPool] = useState('');
  useEffect(() => { api('/api/players').then(setList).catch(() => setList([])); }, []);
  if (!list) return <p>読み込み中…</p>;
  const rows = list.filter((p) => (!only || !p.drafted_by) && (!q || p.name.replace(/\s/g, '').includes(q.replace(/\s/g, '')))
    && (!team || p.npb_team_code === team) && (!cls || p.roster_class === cls) && (!pos || p.position === pos) && (!pool || p.pool === pool));
  return (<>
    <div className="row">
      <input placeholder="選手名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">全球団</option>{Object.entries(TEAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">支配下+育成</option><option value="shihaka">支配下</option><option value="ikusei">育成</option></select>
      <select value={pos} onChange={(e) => setPos(e.target.value)}><option value="">全守備</option>{['投手', '捕手', '内野手', '外野手'].map((x) => <option key={x}>{x}</option>)}</select>
      <select value={pool} onChange={(e) => setPool(e.target.value)}><option value="">再分配+新加入</option><option value="redistribution">再分配</option><option value="newcomer">新加入</option></select>
      <label><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> 未指名のみ</label>
      <b>{rows.length}名 / 全{list.length}名</b>
    </div>
    <div className="scroll" style={{ maxHeight: '75vh' }}><table><thead><tr><th>選手</th><th>元球団</th><th>区分</th><th>守備</th><th>年俸(万)</th><th>状態</th><th>指名</th></tr></thead>
      <tbody>{rows.map((p) => (<tr key={p.id} style={{ background: posColor(p.position) }}>
        <td>{p.name}</td><td>{TEAMS[p.npb_team_code] || p.npb_team_code || ''}</td><td>{p.pool === 'newcomer' ? '新加入' : '再分配'}/{p.roster_class === 'ikusei' ? '育成' : '支配下'}</td>
        <td>{p.position}</td><td>{p.salary}</td><td>{STATUS[p.status] || p.status}</td><td>{p.drafted_by ? '済' : ''}</td></tr>))}</tbody></table></div>
  </>);
}
