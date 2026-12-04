import { ROLES, roleOf } from '../role.js';
import Lineup from './Lineup.jsx';
import ProxyNominate from './ProxyNominate.jsx';
import PushSettings from './PushSettings.jsx';
import React, { useEffect, useState, useCallback } from 'react';
import { api, setToken, getToken, posColor, fmtTime } from '../api.js';
import { useDraft } from './useState.js';

export default function Play() {
  const [me, setMe] = useState(null);
  const { state, reload } = useDraft(undefined, me?.team?.id);
  const [teamId, setTeamId] = useState(''); const [pin, setPin] = useState('');
  const [msg, setMsg] = useState(''); const [players, setPlayers] = useState([]);
  const [q, setQ] = useState(''); const [queue, setQueue] = useState([]);
  const [stats, setStats] = useState({}); const [roleF, setRoleF] = useState('');
  const [posF, setPosF] = useState(''); const [limit, setLimit] = useState(300);
  const loadMe = useCallback(() => api('/api/me').then(setMe).catch(() => setMe({ role: null })), []);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => { const y = state?.season?.year; if (!y) return; api(`/api/stats?year=${y}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {}); }, [state?.season?.year]);
  useEffect(() => { api('/api/players').then(setPlayers).catch(() => {}); }, [state?.pickVersion]);
  const active = state?.sessions.find((s) => ['active', 'bidding'].includes(s.status));
  const myId = me?.team?.id;
  useEffect(() => { if (active && myId) api(`/api/sessions/${active.id}/queue`).then(setQueue).catch(() => {}); }, [active?.id, myId]);

  const run = async (fn, ok) => { try { await fn(); setMsg(ok || '完了しました'); reload(); } catch (e) { setMsg(e.message); } };
  const login = () => run(async () => { const r = await api('/api/login', { method: 'POST', body: { teamId: Number(teamId), pin } }); setToken(r.token); await loadMe(); }, 'ログインしました');
  if (!state || !me) return <p>読み込み中…</p>;
  if (me.role !== 'team') return (
    <div className="card"><h3>チームを選んでPINを入力</h3>
      <div className="row"><select value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">チーム選択</option>
        {state.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <input type="password" inputMode="numeric" placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
        <button disabled={!teamId || !pin} onClick={login}>ログイン</button></div><p className="err">{msg}</p></div>);

  const myTurn = active && active.current_team_id === myId;
  const bidding = active?.status === 'bidding';
  const pool = players.filter((p) => active && !p.drafted_by && p.pool === active.pool && p.roster_class === active.roster_class && (!q || p.name.includes(q)) && (!posF || p.position === posF) && (!roleF || roleOf(stats, p.player_id) === roleF)).sort((a, b) => (Number(b.salary) || 0) - (Number(a.salary) || 0));
  const shown = pool.slice(0, limit);
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const saveQueue = (ids) => { setQueue(ids); return api(`/api/sessions/${active.id}/queue`, { method: 'PUT', body: ids }); };
  return (<>
    <div className="card row"><b>{me.team.name}</b>
      <button className="sub" onClick={async () => { await api('/api/logout', { method: 'POST' }); setToken(null); loadMe(); }}>ログアウト</button>
      <span>自動指名: </span>
      <select value={me.team.auto_mode} onChange={(e) => run(async () => { await api('/api/me/settings', { method: 'PUT', body: { auto_mode: e.target.value, discord_user_id: me.team.discord_user_id } }); await loadMe(); })}>
        <option value="queue_then_pass">時間切れ→候補順に自動指名</option><option value="pass">時間切れ→パス</option></select>
      <input placeholder="Discord ユーザーID(任意)" defaultValue={me.team.discord_user_id || ''}
        onBlur={(e) => run(async () => { await api('/api/me/settings', { method: 'PUT', body: { auto_mode: me.team.auto_mode, discord_user_id: e.target.value } }); await loadMe(); })} /></div>
    <PushSettings />
    {msg && <p>{msg}</p>}
    {!active ? <p>進行中のセッションはありません。</p> : (<>
      <div className={`card${myTurn ? ' myturn' : ''}`}><b>{active.label}</b> {active.current_round}巡目 / 手番: {state.teams.find((t) => t.id === active.current_team_id)?.name || (bidding ? '1位入札受付中' : '-')}
        {' '}/ 締切: {fmtTime(active.deadline_at)} {myTurn && <b className="ok"> ← あなたの番です</b>}
        {myTurn && <button style={{ marginLeft: 12 }} className="sub" onClick={() => run(() => api(`/api/sessions/${active.id}/finish`, { method: 'POST' }), '選択終了にしました')}>選択終了</button>}</div>
      <ProxyNominate active={active} myId={myId} teams={state.teams} onDone={reload} />
      <div className="row"><input placeholder="選手名検索" value={q} onChange={(e) => setQ(e.target.value)} /><select value={posF} onChange={(e) => setPosF(e.target.value)}><option value="">全ポジション</option>{[...new Set(players.map((p) => p.position).filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select>
        <select value={roleF} onChange={(e) => setRoleF(e.target.value)}><option value="">役割:すべて</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
        <span>{pool.length}名中 {shown.length}名を年俸順に表示</span>{pool.length > limit && <button className="sub" onClick={() => setLimit(limit + 300)}>さらに表示</button>}</div>
      <div className="scroll" style={{ maxHeight: 420 }}><table><thead><tr><th>選手</th><th>守備</th><th>役割(推定)</th><th>年俸</th><th></th></tr></thead>
        <tbody>{shown.map((p) => (<tr key={p.id}><td style={{ background: posColor(p.position, roleOf(stats, p.player_id)) }}>{p.name}</td><td style={{ background: posColor(p.position, roleOf(stats, p.player_id)) }}>{p.position}</td><td>{p.position === '投手' ? roleOf(stats, p.player_id) : ''}</td><td>{p.salary}</td>
          <td className="row">
            {bidding && <button onClick={() => run(() => api(`/api/sessions/${active.id}/bid`, { method: 'POST', body: { season_player_id: p.id } }), `${p.name}に入札しました`)}>入札</button>}
            {myTurn && <button onClick={() => confirm(`${p.name} を指名しますか？`) && run(() => api(`/api/sessions/${active.id}/pick`, { method: 'POST', body: { season_player_id: p.id } }), `${p.name}を指名しました`)}>指名</button>}
            <button className="sub" disabled={queue.includes(p.id)} onClick={() => saveQueue([...queue, p.id])}>候補に追加</button></td></tr>))}</tbody></table></div>
      <h3>指名候補リスト（上から順に自動指名）</h3>
      <ol>{queue.map((id, i) => (<li key={id}>{byId[id]?.name || id}{byId[id]?.drafted_by ? '（指名済）' : ''}
        <button className="sub" disabled={!i} onClick={() => { const a = [...queue]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; saveQueue(a); }}>↑</button>
        <button className="sub" onClick={() => saveQueue(queue.filter((x) => x !== id))}>削除</button></li>))}</ol>
    </>)}
    <hr style={{ margin: '24px 0', border: 0, borderTop: '1px solid var(--line)' }} />
    <Lineup mode="edit" />
  </>);
}
