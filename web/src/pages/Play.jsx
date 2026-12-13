import Lineup from './Lineup.jsx';
import ProxyNominate from './ProxyNominate.jsx';
import PushSettings from './PushSettings.jsx';
import QueueList from './QueueList.jsx';
import React, { useEffect, useState, useCallback } from 'react';
import { api, setToken, getToken, fmtTime } from '../api.js';
import { PlayerBrowser } from './Players.jsx';
import { BoardView } from './Board.jsx';
import MyRoster from './MyRoster.jsx';
import { useDraft } from './useState.js';

export default function Play() {
  const [me, setMe] = useState(null);
  const { state, picks, reload } = useDraft(undefined, me?.team?.id);
  const [teamId, setTeamId] = useState(''); const [pin, setPin] = useState('');
  const [msg, setMsg] = useState(''); const [players, setPlayers] = useState([]);
  const [queue, setQueue] = useState([]); const [queueSid, setQueueSid] = useState(null); const [view, setView] = useState('pick'); // pick: 選手を選ぶ / board: 指名表 / mine: 自チームの指名選手
  const [stats, setStats] = useState({});
  const loadMe = useCallback(() => api('/api/me').then(setMe).catch(() => setMe({ role: null })), []);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => { const y = state?.season?.year; if (!y) return; api(`/api/stats?year=${y}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {}); }, [state?.season?.year]);
  useEffect(() => { api('/api/players').then(setPlayers).catch(() => {}); }, [state?.pickVersion]);
  const active = state?.sessions.find((s) => ['active', 'bidding'].includes(s.status));
  const myId = me?.team?.id;
  useEffect(() => { // セッションが変わったら、読み込み済みの印を外す（読み込めるまで保存させない）
    setQueueSid(null);
    if (active && myId) { const sid = active.id; api(`/api/sessions/${sid}/queue`).then((q) => { setQueue(q); setQueueSid(sid); }).catch(() => {}); }
  }, [active?.id, myId]);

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
  const year = state.season?.year;
  const mineCount = picks.filter((p) => p.season_team_id === myId && p.season_player_id).length;
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  // 保存に成功してから画面の並びを更新する（失敗しても、保存済みの候補は消えない）。読み込み前は保存しない
  const saveQueue = async (ids) => {
    if (queueSid !== active.id) throw new Error('候補リストを読み込めていません');
    await api(`/api/sessions/${active.id}/queue`, { method: 'PUT', body: ids });
    setQueue(ids);
  };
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
    {active && (<>
      <div className={`card${myTurn ? ' myturn' : ''}`}><b>{active.label}</b> {active.current_round}巡目 / 手番: {state.teams.find((t) => t.id === active.current_team_id)?.name || (bidding ? '1位入札受付中' : '-')}
        {' '}/ 締切: {fmtTime(active.deadline_at)} {myTurn && <b className="ok"> ← あなたの番です</b>}
        {myTurn && <button style={{ marginLeft: 12 }} className="sub" onClick={() => run(() => api(`/api/sessions/${active.id}/finish`, { method: 'POST' }), '選択終了にしました')}>選択終了</button>}</div>
      <ProxyNominate active={active} myId={myId} teams={state.teams} onDone={reload} />
    </>)}
    <div className="seg play-tabs" role="tablist" aria-label="表示の切り替え">
      {[['pick', '選手を選ぶ'], ['board', '指名表'], ['mine', `自チームの指名選手（${mineCount}）`]].map(([k, l]) => (
        <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>))}
    </div>
    {view === 'board' && <BoardView state={state} picks={picks} compact myId={myId} />}
    {view === 'mine' && <MyRoster state={state} picks={picks} players={players} stats={stats} myId={myId} />}
    {view === 'pick' && (!active ? <p>進行中のセッションはありません。</p> : (<>
      <PlayerBrowser list={players} stats={stats} year={year} lockPool={active.pool} defaultOnly maxHeight="60vh"
        actions={(p) => (<>
          {bidding && <button onClick={() => run(() => api(`/api/sessions/${active.id}/bid`, { method: 'POST', body: { season_player_id: p.id } }), `${p.name}に入札しました`)}>入札</button>}
          {myTurn && <button onClick={() => confirm(`${p.name} を指名しますか？`) && run(() => api(`/api/sessions/${active.id}/pick`, { method: 'POST', body: { season_player_id: p.id } }), `${p.name}を指名しました`)}>指名</button>}
          <button className="sub" disabled={queueSid !== active.id || queue.includes(p.id)} onClick={() => run(() => saveQueue([...queue, p.id]), `${p.name}を候補に追加しました（${queue.length + 1}番目）`)}>{queue.includes(p.id) ? '候補済' : '候補に追加'}</button></>)} />
      <h3>指名候補リスト（上から順に自動指名）</h3>
      <p className="muted">つかんでドラッグ、または ↑↓・先頭へ・末尾へ・順位指定で並べ替えできます。変更はすぐ保存され、「元に戻す」で直前の状態に戻せます。</p>
      <QueueList queue={queue} byId={byId} loaded={queueSid === active.id} onSave={saveQueue} />
    </>))}
    <hr style={{ margin: '24px 0', border: 0, borderTop: '1px solid var(--line)' }} />
    <Lineup mode="edit" />
  </>);
}
