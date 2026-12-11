import React from 'react';
import { posColor, npbStyle } from '../api.js';
import { roleOf } from '../role.js';
import { TEAMS } from './Players.jsx';

/** 自チームが指名した選手の一覧（セッションごと）と、人数・年俸の集計 */
export default function MyRoster({ state, picks, players, stats, myId }) {
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const mine = picks.filter((p) => p.season_team_id === myId);
  const got = mine.filter((p) => p.season_player_id);
  const st = state.stats[myId] || {};
  const season = state.season;
  const count = { 先発: 0, 中継ぎ: 0, 抑え: 0, 捕手: 0, 内野手: 0, 外野手: 0 };
  const roleP = (p) => (p.position === '投手' ? roleOf(stats, p.player_id) : '');
  got.forEach((p) => { if (p.position === '投手') { const r = roleP(p); if (r in count) count[r] += 1; } else if (p.position in count) count[p.position] += 1; });
  const pitchers = got.filter((p) => p.position === '投手').length;
  return (<>
    <div className="card mr-sum">
      <span>支配下 <b>{st.shihakaCount ?? 0}</b> / {season.shihaka_limit}</span>
      <span>育成 <b>{st.ikuseiCount ?? 0}</b></span>
      <span>①の年俸 <b>{st.salaryUsed ?? 0}</b> / {season.salary_cap} 万円（残 <b>{season.salary_cap - (st.salaryUsed ?? 0)}</b>）</span>
      <span>投手 <b>{pitchers}</b>（先発{count.先発}・中継ぎ{count.中継ぎ}・抑え{count.抑え}）</span>
      <span>捕手 <b>{count.捕手}</b></span><span>内野手 <b>{count.内野手}</b></span><span>外野手 <b>{count.外野手}</b></span>
    </div>
    {!got.length && <p>まだ指名した選手がいません。</p>}
    {state.sessions.map((s) => {
      const rows = mine.filter((p) => p.session_id === s.id);
      if (!rows.length) return null;
      const n = rows.filter((p) => p.season_player_id).length;
      return (<div key={s.id} className="mr-grp">
        <h3>{s.label}（{n}名{rows.length > n ? `・パス${rows.length - n}回` : ''}）</h3>
        <div className="scroll"><table>
          <thead><tr><th>巡</th><th>選手</th><th>守備</th><th>役割(推定)</th><th>元球団</th><th>年俸(万)</th><th>区分</th></tr></thead>
          <tbody>{rows.map((p) => (<tr key={p.id}>
            <td>{p.round}</td>
            {p.season_player_id ? (<>
              <td style={{ background: posColor(p.position, roleP(p)) }}>{p.player_name}</td><td>{p.position}</td><td>{roleP(p)}</td>
              <td style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code] || p.npb_team_code || ''}</td>
              <td>{byId[p.season_player_id]?.salary ?? ''}</td><td>{p.roster_class === 'ikusei' ? '育成' : '支配下'}</td>
            </>) : <td colSpan={6}>パス</td>}
          </tr>))}</tbody></table></div>
      </div>);
    })}
  </>);
}
