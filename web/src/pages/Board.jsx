import React, { useEffect, useState } from 'react';
import { useDraft } from './useState.js';
import { api, posColor, fmtTime } from '../api.js';
import { roleOf } from '../role.js';

// 球団名は略称で表示（未設定なら正式名）
const tn = (t) => t?.short_name || t?.name;

export default function Board() {
  const { state, picks, error } = useDraft();
  if (error) return <p className="err">{error}</p>;
  return <BoardView state={state} picks={picks} />;
}

/** 指名表（compact: チーム操作画面向けに全チームが画面に収まる小さめの表示 / myId: 自チームの列を強調） */
export function BoardView({ state, picks, compact = false, myId = null }) {
  const [sid, setSid] = useState(null);
  const [stats, setStats] = useState({});
  const year = state?.season?.year;
  useEffect(() => { if (!year) return; api(`/api/stats?year=${year}`).then((rows) => { const m = {}; rows.forEach((r) => { m[`${r.player_id}|${r.level}|${r.kind}`] = r.data; }); setStats(m); }).catch(() => {}); }, [year]);
  if (!state) return <p>読み込み中…</p>;
  if (!state.season) return <p>シーズンがまだ作成されていません。管理画面から作成してください。</p>;
  const sessions = state.sessions;
  const cur = sessions.find((s) => s.id === sid) || sessions.find((s) => ['active', 'bidding'].includes(s.status)) || sessions[0];
  const order = cur.order?.length ? cur.order : state.teams.map((t) => t.id);
  const teamById = Object.fromEntries(state.teams.map((t) => [t.id, t]));
  const sp = picks.filter((p) => p.session_id === cur.id);
  const rounds = Math.max(cur.current_round || 1, ...sp.map((p) => p.round), 1);
  const fin = new Set(cur.finished || []);
  const cell = (r, tid) => sp.find((p) => p.round === r && p.season_team_id === tid);
  return (
    <div className={compact ? 'board-compact' : ''}>
      <div className="row">
        {sessions.map((s) => (
          <button key={s.id} className={s.id === cur.id ? '' : 'sub'} onClick={() => setSid(s.id)}>{s.label}{['active', 'bidding'].includes(s.status) ? ' ●' : ''}</button>
        ))}
      </div>
      <div className="card">
        状態: <span className="badge">{({ pending: '未開始', active: '進行中', bidding: '入札受付中', paused: '一時停止中', completed: '終了' })[cur.status] || cur.status}</span>
        {cur.status === 'active' && <> / {cur.current_round}巡目 / 手番: <b>{tn(teamById[cur.current_team_id])}</b> / 締切: {fmtTime(cur.deadline_at)}</>}
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>巡</th>{order.map((id) => <th key={id} className={id === myId ? 'me' : ''} style={{ background: teamById[id]?.color || '#1d5139' }}>{tn(teamById[id])}</th>)}</tr></thead>
          <tbody>
            {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
              <tr key={r}><td>{r}</td>
                {order.map((id) => {
                  const p = cell(r, id);
                  const now = cur.status === 'active' && cur.current_round === r && cur.current_team_id === id;
                  return <td key={id} className={`${now ? 'now' : ''}${!p && !now && fin.has(id) ? ' fin' : ''}${id === myId ? ' me' : ''}`.trim()} style={p?.player_name ? { background: posColor(p.position, p.position === '投手' ? roleOf(stats, p.player_id) : '') } : {}}>
                    {p ? (p.player_name ? `${p.player_name}` : 'パス') : now ? '指名中…' : fin.has(id) ? '選択終了' : ''}
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>チーム状況</h3>
      <table>
        <thead><tr><th>チーム</th><th>支配下</th><th>育成</th><th>①の年俸合計(万円)</th><th>キャップ残</th></tr></thead>
        <tbody>{state.teams.map((t) => { const s = state.stats[t.id] || {}; return (
          <tr key={t.id}><td>{t.name}</td><td>{s.shihakaCount ?? 0}/{state.season.shihaka_limit}</td><td>{s.ikuseiCount ?? 0}</td><td>{s.salaryUsed ?? 0}</td>
            <td>{state.season.salary_cap - (s.salaryUsed ?? 0)}</td></tr>); })}</tbody>
      </table>
    </div>
  );
}
