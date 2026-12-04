import React, { useEffect, useState } from 'react';
import { api, posColor } from '../api.js';
export default function Players() {
  const [list, setList] = useState([]); const [q, setQ] = useState(''); const [only, setOnly] = useState(true);
  useEffect(() => { api('/api/players').then(setList).catch(() => {}); }, []);
  const rows = list.filter((p) => (!only || !p.drafted_by) && (!q || p.name.includes(q)));
  return (<>
    <div className="row"><input placeholder="選手名で検索" value={q} onChange={(e) => setQ(e.target.value)} />
      <label><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> 未指名のみ</label><span>{rows.length}名</span></div>
    <div className="scroll"><table><thead><tr><th>選手</th><th>区分</th><th>守備</th><th>年俸(万)</th><th>状態</th><th>指名</th></tr></thead>
      <tbody>{rows.slice(0, 500).map((p) => (<tr key={p.id} style={{ background: posColor(p.position) }}>
        <td>{p.name}</td><td>{p.pool}/{p.roster_class}</td><td>{p.position}</td><td>{p.salary}</td><td>{p.status}</td><td>{p.drafted_by ? '済' : ''}</td></tr>))}</tbody></table></div>
  </>);
}
