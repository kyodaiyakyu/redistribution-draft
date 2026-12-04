import React, { useEffect, useState } from 'react';
import { api, setToken, getToken, fmtTime } from '../api.js';
import { useDraft } from './useState.js';

function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const split = (l) => { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const head = split(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v.trim()])));
}

function Lottery({ sid, teams, run, A }) {
  const [info, setInfo] = useState(null);
  const load = () => api(`/api/sessions/${sid}/bids`).then(setInfo).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [sid]);
  const closed = info?.rounds?.filter((r) => r.status === 'closed').pop();
  const pend = (closed?.bids || []).filter((b) => b.result === 'pending');
  const groups = {};
  pend.forEach((b) => { (groups[b.season_player_id] ||= { name: b.player_name, teams: [] }).teams.push(b.season_team_id); });
  const tn = (id) => teams.find((t) => t.id === id)?.name;
  return <div style={{ width: '100%' }}>{Object.entries(groups).map(([pid, g]) => (<div key={pid} className="row">
    <b>{g.name}</b> 競合: {g.teams.length > 1 ? '' : '(単独)'}
    {g.teams.map((t) => <button key={t} className="sub" onClick={() => run(async () => { await A(`/sessions/${sid}/bids/resolve`, { season_player_id: Number(pid), winner_team_id: t }); load(); }, `${g.name}は${tn(t)}が獲得`)}>{tn(t)}が当選</button>)}</div>))}</div>;
}

function PinCell({ team, run, A }) {
  const [v, setV] = useState('');
  const save = () => run(async () => { await A(`/teams/${team.id}`, { pin: v }, 'PUT'); setV(''); }, `${team.name}のPINを設定しました`);
  return (<span className="row"><input type="password" inputMode="numeric" maxLength={8} placeholder="4〜8桁" size={8} value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && v.length >= 4 && save()} />
    <button className="sub" disabled={v.length < 4} onClick={save}>設定</button>
    <span className={team.has_pin ? 'ok' : 'err'}>{team.has_pin ? '設定済' : '未設定'}</span></span>);
}

function OrderEditor({ session, teams, run, A }) {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(session.order?.length ? session.order : teams.map((t) => t.id));
  const name = (id) => teams.find((t) => t.id === id)?.name;
  const move = (i, d) => { const a = [...ids]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setIds(a); };
  if (!open) return <button className="sub" onClick={() => { setIds(session.order?.length ? session.order : teams.map((t) => t.id)); setOpen(true); }}>指名順{session.order?.length ? '（設定済）' : '（未設定）'}</button>;
  return (<div className="card" style={{ width: '100%' }}><b>{session.label} の指名順（上が1位）</b>
    <ol>{ids.map((id, i) => <li key={id}>{name(id)} <button className="sub" onClick={() => move(i, -1)}>↑</button><button className="sub" onClick={() => move(i, 1)}>↓</button></li>)}</ol>
    <div className="row"><button onClick={() => run(async () => { await A(`/sessions/${session.id}/order`, { teamIds: ids, applyAll: false }, 'PUT'); setOpen(false); }, '指名順を保存しました')}>このセッションに保存</button>
      <button className="sub" onClick={() => confirm('未開始の全セッションに同じ指名順を設定しますか？') && run(async () => { await A(`/sessions/${session.id}/order`, { teamIds: ids, applyAll: true }, 'PUT'); setOpen(false); }, '全セッションに設定しました')}>未開始の全セッションに適用</button>
      <button className="sub" onClick={() => setOpen(false)}>閉じる</button></div></div>);
}


function RehearsalCard({ run, A }) {
  const [list, setList] = useState([]);
  const [pin, setPin] = useState('0000');
  const load = () => api('/api/seasons').then((r) => setList(r.filter((x) => x.status === 'rehearsal'))).catch(() => {});
  useEffect(() => { load(); }, []);
  const r = list[0];
  return (<div className="card"><h3>リハーサル（練習用シーズン）</h3>
    <p>本番のチーム・選手をコピーした練習用のシーズンです。本番の指名には影響せず、Discordへの通知も送られません。持ち時間は各セッション1分、夜間停止はなしで作られます。</p>
    {!r ? (<div className="row"><label>全チーム共通のPIN <input value={pin} onChange={(e) => setPin(e.target.value)} size={8} /></label>
      <button onClick={() => run(async () => { await A('/rehearsal', { pin }); load(); }, 'リハーサル用シーズンを作成しました')}>リハーサル用シーズンを作成</button></div>)
      : (<div className="row"><b>{r.name}</b>
        <a href={`/?season=${r.id}`}>リハーサルを開く</a>
        <a href={`/admin?season=${r.id}`}>リハーサルの管理画面</a>
        <button className="sub" onClick={() => confirm('リハーサル用シーズンを削除します。よろしいですか？') && run(async () => { await A(`/rehearsal/${r.id}`, null, 'DELETE'); load(); }, '削除しました')}>削除</button></div>)}
    <p>リハーサルは別のタブで開きます。管理者ログインとチームログインは、本番とは別にやり直しが必要です。</p></div>);
}

function StatsImport({ season, run, A }) {
  const [info, setInfo] = useState('');
  const onFile = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const rows = j.rows || []; let imported = 0; const unmatched = [];
      for (let i = 0; i < rows.length; i += 400) {
        setInfo(`取込中… ${i}/${rows.length}`);
        const r = await A('/import/stats', { season_id: season.id, year: j.year, rows: rows.slice(i, i + 400) });
        imported += r.imported; unmatched.push(...r.unmatched);
      }
      setInfo(`${j.year}年: ${imported}件を取り込みました。照合できなかった選手 ${unmatched.length}件（成績のみの選手や表記違い）。${unmatched.slice(0, 15).join('、')}${unmatched.length > 15 ? ' ほか' : ''}`);
    } catch (err) { setInfo(err.message); }
  };
  return (<div className="card"><h3>成績データ取込（stats_import.json）</h3>
    <p>scripts/fetch_stats.py で作成したファイルを選びます。再取込すると上書きされます。</p>
    <input type="file" accept=".json" onChange={onFile} /><p>{info}</p></div>);
}

function BulkStatus({ season, run, A }) {
  const [text, setText] = useState('');
  const [rep, setRep] = useState(null);
  const items = () => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [name, action, team] = l.split(/[,，\t]/).map((x) => x?.trim()); return { name, action, team: team || undefined }; });
  const go = (dry) => run(async () => { const r = await A('/season-players/bulk', { season_id: season.id, items: items(), dry_run: dry }); setRep(r.report); }, dry ? '確認しました' : '反映しました');
  return (<div className="card"><h3>選手の状態を一括変更（MLB移籍・引退・削除）</h3>
    <p>1行に「選手名,状態」。状態は 現役 / MLB / 引退 / その他 / 削除。同名の選手がいる場合は「選手名,状態,球団コード」。</p>
    <textarea rows={6} style={{ width: '100%' }} placeholder={'佐藤輝明,MLB\n石川雅規,引退\nデュプランティエ,削除'} value={text} onChange={(e) => setText(e.target.value)} />
    <div className="row"><button className="sub" onClick={() => go(true)}>確認（反映しない）</button><button onClick={() => confirm('反映しますか？') && go(false)}>反映</button></div>
    {rep && <pre style={{ maxHeight: 240, overflow: 'auto' }}>{rep.map((r) => `${r.ok ? '○' : '×'} ${r.name}: ${r.result}`).join('\n')}</pre>}</div>);
}

export default function Admin() {
  const { state, reload } = useDraft(5000);
  const [me, setMe] = useState(null); const [pin, setPin] = useState(''); const [msg, setMsg] = useState('');
  const [csvRows, setCsvRows] = useState(null); const [preview, setPreview] = useState(null);
  const [logs, setLogs] = useState([]);
  const loadMe = () => api('/api/me').then(setMe).catch(() => setMe({}));
  useEffect(() => { loadMe(); }, []);
  const run = async (fn, ok = '完了しました') => { try { const r = await fn(); setMsg(ok); reload(); return r; } catch (e) { setMsg(e.message); } };
  if (!me || !state) return <p>読み込み中…</p>;
  if (me.role !== 'admin') return (<div className="card"><h3>管理者ログイン</h3><div className="row">
    <input type="password" placeholder="管理者PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
    <button onClick={() => run(async () => { const r = await api('/api/login', { method: 'POST', body: { admin: true, pin } }); setToken(r.token); await loadMe(); })}>ログイン</button></div><p className="err">{msg}</p></div>);
  const A = (p, body, method = 'POST') => api('/api/admin' + p, { method, body });
  const season = state.season;
  return (<>
    {msg && <p>{msg}</p>}
    {!season && <div className="card"><button onClick={() => run(() => A('/seasons', { year: 2026 }), '2026年度を作成しました')}>2026年度を作成</button></div>}
    {season && (<>
      <div className="card"><h3>シーズン設定（{season.name}）</h3><div className="row">
        <label>サラリーキャップ(万円) <input type="number" defaultValue={season.salary_cap} onBlur={(e) => run(() => A(`/seasons/${season.id}`, { salary_cap: Number(e.target.value) }, 'PUT'))} /></label>
        <label>支配下上限 <input type="number" defaultValue={season.shihaka_limit} onBlur={(e) => run(() => A(`/seasons/${season.id}`, { shihaka_limit: Number(e.target.value) }, 'PUT'))} /></label>
        <label><input type="checkbox" defaultChecked={!!season.night_pause_enabled} onChange={(e) => run(() => A(`/seasons/${season.id}`, { night_pause_enabled: e.target.checked ? 1 : 0 }, 'PUT'))} /> 夜間停止</label>
        <input defaultValue={season.night_pause_start} size={5} onBlur={(e) => run(() => A(`/seasons/${season.id}`, { night_pause_start: e.target.value }, 'PUT'))} />〜
        <input defaultValue={season.night_pause_end} size={5} onBlur={(e) => run(() => A(`/seasons/${season.id}`, { night_pause_end: e.target.value }, 'PUT'))} /></div></div>

      <div className="card"><h3>チーム（名前・PIN・Discord）</h3><table><thead><tr><th>#</th><th>名前</th><th>略称</th><th>色</th><th>担当</th><th>PIN再設定</th></tr></thead><tbody>
        {state.teams.map((t) => (<tr key={t.id}><td>{t.id}</td>
          {['name', 'short_name', 'color', 'owner_name'].map((f) => <td key={f}><input defaultValue={t[f] || ''} size={f === 'color' ? 8 : 14} onBlur={(e) => e.target.value !== (t[f] || '') && run(() => A(`/teams/${t.id}`, { [f]: e.target.value }, 'PUT'))} /></td>)}
          <td><PinCell team={t} run={run} A={A} /></td></tr>))}</tbody></table>
        <small>PIN欄に4〜8桁の数字を入れて「設定」を押します（設定済みのPINは表示されません）。</small></div>

      <div className="card"><h3>セッション進行</h3>{state.sessions.map((s) => (<div key={s.id} className="row" style={{ marginBottom: 8 }}>
        <b>{s.label}</b><span className="badge">{s.status}</span>
        <label>制限(分)<input type="number" size={4} style={{ width: 70 }} defaultValue={s.time_limit_min ?? ''} onBlur={(e) => run(() => A(`/sessions/${s.id}`, { time_limit_min: e.target.value }, 'PUT'))} /></label>
        <label>候補有時(分)<input type="number" style={{ width: 70 }} defaultValue={s.queue_time_limit_min ?? ''} onBlur={(e) => run(() => A(`/sessions/${s.id}`, { queue_time_limit_min: e.target.value }, 'PUT'))} /></label>
        <OrderEditor session={s} teams={state.teams} run={run} A={A} />
        {s.status === 'pending' && <button onClick={() => confirm('開始しますか？') && run(() => A(`/sessions/${s.id}/start`, {}))}>開始</button>}
        {['active', 'bidding'].includes(s.status) && <>
          <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/pause`, {}))}>一時停止</button>
          <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/resume`, {}))}>再開</button>
          <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/force-timeout`, {}))}>強制タイムアウト</button>
          {s.status === 'bidding' && <>
            <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/bids/open`, {}), '再入札を開始しました')}>再入札開始</button>
            <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/bids/close`, {}))}>入札締切</button>
            <Lottery sid={s.id} teams={state.teams} run={run} A={A} /></>}
          <span>手番: {state.teams.find((t) => t.id === s.current_team_id)?.name || '-'} / {fmtTime(s.deadline_at)}</span></>}</div>))}</div>

      <div className="card"><h3>選手データ取込（CSV）</h3>
        <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; const rows = parseCsv(await f.text()); setCsvRows(rows); run(async () => setPreview(await A('/import/players/preview', { season_id: season.id, rows })), `${rows.length}行を読み込みました`); }} />
        {preview && <pre style={{ maxHeight: 200, overflow: 'auto' }}>{JSON.stringify(preview.summary || preview, null, 1).slice(0, 3000)}</pre>}
        {csvRows && <button onClick={() => run(() => A('/import/players/commit', { season_id: season.id, rows: csvRows }), '取込を確定しました')}>この内容で取込を確定</button>}</div>

      <RehearsalCard run={run} A={A} />
      <StatsImport season={season} run={run} A={A} />
      <BulkStatus season={season} run={run} A={A} />

      <div className="card"><h3>ログ・バックアップ</h3><div className="row">
        <button className="sub" onClick={() => run(async () => setLogs((await api('/api/admin/logs')) || []))}>ログ表示</button>
        <button className="sub" onClick={() => run(() => A('/test-notification', {}), 'テスト通知を送りました')}>Discordテスト通知</button>
        <button className="sub" onClick={async () => { const d = await api('/api/admin/backup'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' })); a.download = `kbs-backup-${Date.now()}.json`; a.click(); }}>バックアップDL</button></div>
        <pre style={{ maxHeight: 200, overflow: 'auto' }}>{logs.map((l) => `${l.created_at} ${l.action} ${l.detail || ''}`).join('\n')}</pre></div>
    </>)}
  </>);
}
