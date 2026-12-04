import React, { useEffect, useMemo, useState } from 'react';
import { api, posColor, npbStyle } from '../api.js';
import { useDraft } from './useState.js';
import { roleOf } from '../role.js';

const POS = ['投手', '捕手', '内野手', '外野手'];
const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };

export default function Teams() {
  const { state, picks, error } = useDraft(10000);
  const [players, setPlayers] = useState([]);
  const [stats, setStats] = useState({});
  const [sel, setSel] = useState(null);
  const year = state?.season?.year;

  useEffect(() => { api('/api/players').then(setPlayers).catch(() => {}); }, [picks.length]);
  useEffect(() => {
    if (!year) return;
    api(`/api/stats?year=${year}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {});
  }, [year]);

  const roster = useMemo(() => {
    const m = {};
    const pickBy = Object.fromEntries(picks.filter((p) => p.season_player_id).map((p) => [p.season_player_id, p]));
    players.forEach((p) => {
      if (!p.drafted_by) return;
      (m[p.drafted_by] ||= []).push({ ...p, role: p.position === '投手' ? roleOf(stats, p.player_id) : '', pick: pickBy[p.id] });
    });
    return m;
  }, [players, picks, stats]);

  if (error) return <p className="err">{error}</p>;
  if (!state) return <p>読み込み中…</p>;
  if (!state.season) return <p>シーズンがまだ作成されていません。</p>;
  const { season, teams, sessions } = state;
  const label = Object.fromEntries(sessions.map((s) => [s.id, s.label]));
  const summary = (tid) => {
    const r = roster[tid] || [];
    const st = state.stats[tid] || {};
    const cnt = (f) => r.filter(f).length;
    return {
      shihaka: st.shihakaCount ?? 0, ikusei: st.ikuseiCount ?? 0, used: st.salaryUsed ?? 0,
      pos: Object.fromEntries(POS.map((x) => [x, cnt((p) => p.position === x)])),
      role: { 先発: cnt((p) => p.role === '先発'), 中継ぎ: cnt((p) => p.role === '中継ぎ'), 抑え: cnt((p) => p.role === '抑え'), 不明: cnt((p) => p.position === '投手' && !p.role) },
    };
  };
  const cur = teams.find((t) => t.id === sel);
  const list = cur ? [...(roster[cur.id] || [])].sort((a, b) => (a.roster_class === b.roster_class ? 0 : a.roster_class === 'shihaka' ? -1 : 1)
    || POS.indexOf(a.position) - POS.indexOf(b.position) || b.salary - a.salary) : [];
  const s = cur ? summary(cur.id) : null;

  return (<>
    <h3>チーム構成</h3>
    <div className="scroll"><table>
      <thead><tr><th>チーム</th><th>支配下</th><th>残り枠</th><th>育成</th><th>①年俸合計</th><th>キャップ残</th>
        <th>投手</th><th>(先発</th><th>中継ぎ</th><th>抑え)</th><th>捕手</th><th>内野手</th><th>外野手</th></tr></thead>
      <tbody>{teams.map((t) => { const x = summary(t.id); const left = season.salary_cap - x.used; return (
        <tr key={t.id} style={t.id === sel ? { outline: '2px solid #1d5139' } : {}}>
          <td><a href="#" onClick={(e) => { e.preventDefault(); setSel(t.id === sel ? null : t.id); }} style={{ fontWeight: 'bold', color: t.color || undefined }}>{t.name}</a></td>
          <td>{x.shihaka}/{season.shihaka_limit}</td><td>{season.shihaka_limit - x.shihaka}</td><td>{x.ikusei}</td>
          <td style={{ textAlign: 'right' }}>{x.used.toLocaleString()}</td>
          <td style={{ textAlign: 'right', color: left < 0 ? 'red' : undefined }}>{left.toLocaleString()}</td>
          <td>{x.pos['投手']}</td><td>{x.role['先発']}</td><td>{x.role['中継ぎ']}</td><td>{x.role['抑え']}</td>
          <td>{x.pos['捕手']}</td><td>{x.pos['内野手']}</td><td>{x.pos['外野手']}</td></tr>); })}</tbody>
    </table></div>
    <p style={{ fontSize: 12 }}>年俸は①再分配支配下の指名分のみ（キャップ対象）。先発/中継ぎ/抑えは2026成績からの推定で、成績が無い投手は含まれません。チーム名を押すと選手一覧が開きます。</p>
    {cur && (<div className="card">
      <h3 style={{ color: cur.color || undefined }}>{cur.name}（オーナー: {cur.owner_name || '-'}）</h3>
      <p>支配下 {s.shihaka}/{season.shihaka_limit}（残り{season.shihaka_limit - s.shihaka}）／育成 {s.ikusei}／①年俸 {s.used.toLocaleString()} / {season.salary_cap.toLocaleString()} 万円（残り {(season.salary_cap - s.used).toLocaleString()}）</p>
      <div className="scroll" style={{ maxHeight: '60vh' }}><table>
        <thead><tr><th>区分</th><th>守備</th><th>役割(推定)</th><th>選手</th><th>元球団</th><th>由来</th><th>年俸(万)</th><th>指名</th></tr></thead>
        <tbody>{list.map((p) => (<tr key={p.id}>
          <td style={{ background: posColor(p.position, p.role) }}>{p.roster_class === 'ikusei' ? '育成' : '支配下'}</td><td style={{ background: posColor(p.position, p.role) }}>{p.position}</td><td>{p.role}</td><td>{p.name}</td>
          <td style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code] || p.npb_team_code || ''}</td><td>{p.pool === 'newcomer' ? '新加入' : '再分配'}</td>
          <td style={{ textAlign: 'right' }}>{p.salary}</td><td>{p.pick ? `${label[p.pick.session_id] || ''} ${p.pick.round}巡` : ''}</td></tr>))}
          {!list.length && <tr><td colSpan={8}>まだ指名がありません</td></tr>}</tbody></table></div></div>)}
  </>);
}
