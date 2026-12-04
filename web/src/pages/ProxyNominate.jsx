import React, { useCallback, useEffect, useState } from 'react';
import { api, posColor, npbStyle, fmtTime } from '../api.js';
import { usePolling } from '../poll.js';

const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const NOTE = {
  not_turn: 'このチームの手番ではありません。手番が来たら、ここに候補が出ます。',
  inactive: 'このセッションは進行中ではありません。',
  bidding: '1位入札の受付中は、代理指名できません。',
  limit: 'このチームは支配下の上限に達しているため、指名できません。',
  empty: '候補リストに、今指名できる選手がいません。',
};

// 代理指名: 手番中の他チームについて、候補リストの最上位（指名できる1人）だけを表示して指名する
export default function ProxyNominate({ active, myId, teams, onDone }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [info, setInfo] = useState(null);
  const [msg, setMsg] = useState(null); // {text, ok}
  const sid = active?.id;

  const load = useCallback(() => {
    if (!sid || !target) { setInfo(null); return Promise.resolve(); }
    return api(`/api/sessions/${sid}/proxy/${target}`).then(setInfo).catch((e) => setInfo({ error: e.message }));
  }, [sid, target]);
  useEffect(() => { if (open) load(); }, [open, load, active?.current_team_id, active?.current_round]);
  usePolling(() => (open ? load() : null), 5000, [open, load]);

  const others = teams.filter((t) => t.id !== myId);
  const tName = teams.find((t) => t.id === Number(target))?.name;
  const c = info?.candidate;
  const nominate = async () => {
    if (!confirm(`${tName} の代理として ${c.name} を指名しますか？`)) return;
    try {
      await api(`/api/sessions/${sid}/proxy-nominate`, { method: 'POST', body: { team_id: Number(target), season_player_id: c.id } });
      setMsg({ ok: true, text: `${tName}の代理で ${c.name} を指名しました` });
      onDone && onDone();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    load();
  };

  return (<div className="card">
    <div className="row"><b>代理指名</b>
      <button className="sub" onClick={() => { setOpen(!open); setMsg(null); }}>{open ? '閉じる' : '代理指名モードにする'}</button>
      {!open && <span style={{ fontSize: 13 }}>手番のチームが不在のとき、そのチームの候補リストの最上位を代わりに指名できます。</span>}</div>
    {open && (<>
      <div className="row" style={{ marginTop: 10 }}>
        <select value={target} onChange={(e) => { setTarget(e.target.value); setInfo(null); setMsg(null); }}>
          <option value="">チームを選択</option>
          {others.map((t) => <option key={t.id} value={t.id}>{t.name}{active?.current_team_id === t.id ? '（手番中）' : ''}</option>)}</select>
        {target && <button className="sub" onClick={load}>更新</button>}</div>
      {info?.error && <p className="err">{info.error}</p>}
      {info && !info.error && info.state !== 'ready' && <p>{NOTE[info.state] || ''}</p>}
      {info?.state === 'ready' && c && (<div style={{ marginTop: 10 }}>
        <p style={{ margin: '0 0 6px' }}>{tName} の {info.round}巡目（締切 {fmtTime(info.deadline_at ? Date.parse(info.deadline_at) : null)}）で、候補リストの中で最も順位が高く指名できる選手です。</p>
        <table><thead><tr><th>選手</th><th>守備</th><th>元球団</th><th>年俸</th></tr></thead>
          <tbody><tr><td style={{ background: posColor(c.position, c.pitcher_role || '') }}>{c.name}</td><td style={{ background: posColor(c.position, c.pitcher_role || '') }}>{c.position}</td>
            <td style={npbStyle(c.npb_team_code)}>{TEAMS[c.npb_team_code] || ''}</td><td>{c.salary}</td></tr></tbody></table>
        <p><button onClick={nominate}>{tName}の代理で指名</button></p></div>)}
      {msg && <p className={msg.ok ? 'ok' : 'err'} style={msg.ok ? {} : { fontWeight: 700 }}>{msg.text}</p>}
    </>)}
  </div>);
}
