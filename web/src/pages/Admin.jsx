import React, { useEffect, useState } from 'react';
import { api, setToken, getToken, fmtTime } from '../api.js';
import { useDraft } from './useState.js';
import { usePolling } from '../poll.js';

function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const split = (l) => { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const head = split(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v.trim()])));
}

function Lottery({ sid, teams, run, A }) {
  const [info, setInfo] = useState(null);
  const load = () => api(`/api/sessions/${sid}/bids`).then(setInfo).catch(() => {});
  useEffect(() => { load(); }, [sid]);
  usePolling(load, 8000, [sid]);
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
      const rows = j.rows || []; let imported = 0, unchanged = 0; const unmatched = [];
      for (let i = 0; i < rows.length; i += 400) {
        setInfo(`取込中… ${i}/${rows.length}`);
        const r = await A('/import/stats', { season_id: season.id, year: j.year, rows: rows.slice(i, i + 400) });
        imported += r.imported; unchanged += r.unchanged || 0; unmatched.push(...r.unmatched);
      }
      setInfo(`${j.year}年: ${imported}件を更新しました（変更なし${unchanged}件）。照合できなかった選手 ${unmatched.length}件（成績のみの選手や表記違い）。${unmatched.slice(0, 15).join('、')}${unmatched.length > 15 ? ' ほか' : ''}`);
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


const STATUS_JA = { pending: '未開始', active: '進行中', bidding: '入札受付中', paused: '一時停止中', completed: '終了' };
const TABS = [['prep', '準備'], ['run', '進行'], ['fix', '指名の修正'], ['data', 'データ取込'], ['log', '記録・バックアップ']];

function PlayerPicker({ players, onPick, label, buttonText }) {
  const [q, setQ] = useState(''); const [id, setId] = useState('');
  const nq = q.replace(/\s/g, '');
  const list = nq ? players.filter((p) => p.name.replace(/\s/g, '').includes(nq)).slice(0, 50) : [];
  return (<span className="row">
    <input placeholder={label || '選手名で検索'} value={q} onChange={(e) => { setQ(e.target.value); setId(''); }} size={14} />
    <select value={id} onChange={(e) => setId(e.target.value)}><option value="">{nq ? `${list.length}件` : '（検索してください）'}</option>
      {list.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.position} {p.salary}万）</option>)}</select>
    <button disabled={!id} onClick={() => { onPick(Number(id)); setQ(''); setId(''); }}>{buttonText || '決定'}</button></span>);
}

function Checklist({ state, players, setTab }) {
  const teams = state.teams;
  const sess = state.sessions;
  const pool = (po, rc) => players.filter((p) => p.pool === po && p.roster_class === rc && p.status === 'active').length;
  const items = [
    ['チーム名・色・オーナーを設定', teams.every((t) => t.name && !/^チーム\d+$/.test(t.name)), `${teams.filter((t) => t.name && !/^チーム\d+$/.test(t.name)).length}/${teams.length}チーム`],
    ['全チームのPINを設定', teams.every((t) => t.has_pin), `${teams.filter((t) => t.has_pin).length}/${teams.length}チーム`],
    ['選手データを取込（再分配・新加入）', players.length > 0 && pool('newcomer', 'shihaka') + pool('newcomer', 'ikusei') > 0, `現役 ${players.filter((p) => p.status === 'active').length}人（新加入 ${pool('newcomer', 'shihaka') + pool('newcomer', 'ikusei')}人）`],
    ['各セッションの指名順を設定', sess.every((x) => x.order?.length === teams.length), `${sess.filter((x) => x.order?.length === teams.length).length}/${sess.length}セッション`],
    ['持ち時間・夜間停止を確認', sess.every((x) => x.time_limit_min), `持ち時間 ${sess.map((x) => x.time_limit_min).join('/')}分`],
  ];
  return (<div className="card"><h3>開始前チェック</h3>
    <table><tbody>{items.map(([t, okf, info]) => (<tr key={t}><td style={{ color: okf ? '#080' : '#c60', fontWeight: 'bold' }}>{okf ? '✔' : '！'}</td><td>{t}</td><td>{info}</td></tr>))}</tbody></table>
    <p style={{ fontSize: 12 }}>成績・MLB/引退の反映、Discordテスト通知、リハーサルは「データ取込」「記録」「準備」のタブから。詳しくは docs/本番確認チェックリスト.md。</p></div>);
}

function TurnPanel({ s, state, players, run, A, setMsg }) {
  const [min, setMin] = useState(60); const [tid, setTid] = useState('');
  const teamName = (id) => state.teams.find((t) => t.id === id)?.name || '-';
  const avail = players.filter((p) => !p.drafted_by && p.pool === s.pool && p.roster_class === s.roster_class && p.status === 'active');
  return (<div className="card" style={s.status === 'active' ? { borderColor: '#1d5139' } : {}}>
    <div className="row"><b>{s.label}</b><span className="badge">{STATUS_JA[s.status] || s.status}</span>
      {s.status === 'pending' && <button onClick={() => confirm(`${s.label}を開始しますか？`) && run(() => A(`/sessions/${s.id}/start`, {}), '開始しました')}>開始</button>}
      {s.status === 'completed' && <span>全指名が終了しました</span>}</div>
    {['active', 'paused'].includes(s.status) && (<>
      <p>{s.current_round}巡目 / 手番: <b>{teamName(s.current_team_id)}</b> / 締切: {fmtTime(s.deadline_at)}</p>
      <div className="row">
        {s.status === 'active' && <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/pause`, {}), '一時停止しました')}>一時停止</button>}
        {s.status === 'paused' && <button onClick={() => run(() => A(`/sessions/${s.id}/resume`, {}), '再開しました')}>再開</button>}
        <label>締切を延長 <input type="number" value={min} onChange={(e) => setMin(e.target.value)} style={{ width: 70 }} />分</label>
        <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/extend`, { minutes: Number(min) }), `${min}分延長しました`)}>延長</button>
        <button className="sub" onClick={() => confirm('今の手番を時間切れとして処理します。よろしいですか？') && run(() => A(`/sessions/${s.id}/force-timeout`, {}), '時間切れ処理をしました')}>強制タイムアウト</button></div>
      <div className="row" style={{ marginTop: 8 }}><span>代理指名（{teamName(s.current_team_id)}の代わりに）:</span>
        <PlayerPicker players={avail} buttonText="代理指名" onPick={(id) => confirm('代理で指名します。よろしいですか？') && run(() => A(`/sessions/${s.id}/proxy-pick`, { season_player_id: id }), '代理指名しました')} /></div>
      <div className="row" style={{ marginTop: 8 }}><span>選択終了の操作:</span>
        <select value={tid} onChange={(e) => setTid(e.target.value)}><option value="">チームを選択</option>{state.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <button className="sub" disabled={!tid} onClick={() => run(() => A(`/sessions/${s.id}/finish-team`, { team_id: Number(tid) }), '選択終了にしました')}>選択終了にする</button>
        <button className="sub" disabled={!tid} onClick={() => run(() => A(`/sessions/${s.id}/finish-team`, { team_id: Number(tid), undo: true }), '選択終了を取り消しました')}>終了を取り消す</button></div></>)}
    {s.status === 'bidding' && (<>
      <p>1巡目の入札受付中です。全チームが入札したら「入札締切」で結果を確定します。</p>
      <div className="row"><span>代理入札:</span>
        <select value={tid} onChange={(e) => setTid(e.target.value)}><option value="">チームを選択</option>{state.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <PlayerPicker players={avail} buttonText="代理で入札" onPick={(id) => tid ? confirm('代理で入札します。よろしいですか？') && run(() => A(`/sessions/${s.id}/proxy-bid`, { team_id: Number(tid), season_player_id: id }), '代理入札しました') : setMsg('先にチームを選んでください')} /></div>
      <div className="row"><button onClick={() => run(() => A(`/sessions/${s.id}/bids/close`, {}), '入札を締め切りました')}>入札締切</button>
        <button className="sub" onClick={() => run(() => A(`/sessions/${s.id}/bids/open`, {}), '再入札を開始しました')}>再入札開始</button></div>
      <Lottery sid={s.id} teams={state.teams} run={run} A={A} /></>)}
  </div>);
}

function PicksPanel({ state, picks, players, run, A }) {
  const [n, setN] = useState(30); const [rep, setRep] = useState(null);
  const label = Object.fromEntries(state.sessions.map((x) => [x.id, x]));
  const tn = (id) => state.teams.find((t) => t.id === id)?.name || id;
  const list = [...picks].sort((a, b) => b.id - a.id).slice(0, n);
  // 手番をやり直せるのは、セッションごとに最も新しい指名（そのあとが自動パスだけの場合を含む）
  const redoable = new Set();
  state.sessions.forEach((x) => { const ps = picks.filter((p) => p.session_id === x.id); const last = [...ps].sort((a, b) => b.id - a.id).find((p) => p.method !== 'pass_limit'); if (last && last.method !== 'bid') redoable.add(last.id); });
  return (<div className="card"><h3>指名の修正（取消・差替）</h3>
    <p style={{ fontSize: 13 }}>誤指名は「取消」で白紙に戻せます（その選手は再び指名可能になります）。「差替」は同じチームの指名を別の選手に置き換えます。「取消」だけだと、その枠の手番は戻りません。直近の指名には「取消して手番をやり直す」が出ます（そのチームの手番に戻り、持ち時間は最初から数え直します）。</p>
    <div className="scroll" style={{ maxHeight: '60vh' }}><table><thead><tr><th>#</th><th>セッション</th><th>巡</th><th>チーム</th><th>選手</th><th>方法</th><th></th></tr></thead><tbody>
      {list.map((p) => (<tr key={p.id}><td>{p.id}</td><td>{label[p.session_id]?.label}</td><td>{p.round}</td><td>{tn(p.season_team_id)}</td><td>{p.player_name || 'パス'}</td><td>{p.method}</td>
        <td className="row">{redoable.has(p.id) && <button onClick={() => confirm(`${tn(p.season_team_id)}の ${p.player_name || 'パス'} を取り消して、${p.round}巡目の手番をやり直します。よろしいですか？`) && run(() => A(`/picks/${p.id}/redo`, {}), '取り消して、手番をやり直しにしました')}>取消して手番をやり直す</button>}
          {p.season_player_id && <>
          <button className="sub" onClick={() => confirm(`${tn(p.season_team_id)}の ${p.player_name} の指名を取り消します。よろしいですか？`) && run(() => A(`/picks/${p.id}/void`, {}), '取り消しました')}>取消</button>
          <button className="sub" onClick={() => setRep(rep === p.id ? null : p.id)}>差替</button></>}</td></tr>))}</tbody></table></div>
    {picks.length > n && <button className="sub" onClick={() => setN(n + 30)}>さらに表示</button>}
    {rep && (() => { const p = picks.find((x) => x.id === rep); const ss = label[p?.session_id]; const avail = players.filter((x) => !x.drafted_by && x.pool === ss?.pool && x.roster_class === ss?.roster_class && x.status === 'active');
      return (<div className="row" style={{ marginTop: 8 }}><b>{p.player_name} の差替先:</b>
        <PlayerPicker players={avail} buttonText="差し替える" onPick={(id) => confirm('差し替えますか？') && run(async () => { await A(`/picks/${p.id}/replace`, { season_player_id: id }); setRep(null); }, '差し替えました')} /></div>); })()}
  </div>);
}

// 自動処理(Cron)の稼働状況。止まっていると時間切れ処理も通知も動かないので、赤く目立たせる
function HealthBar() {
  const [h, setH] = useState(null);
  const load = () => api('/api/admin/health').then(setH).catch(() => setH({ error: true }));
  useEffect(() => { load(); }, []);
  usePolling(load, 30000, []);
  if (!h) return null;
  if (h.error) return <p className="err">稼働状況を取得できませんでした</p>;
  const ago = h.cron_age_sec == null ? '記録なし' : h.cron_age_sec < 90 ? `${h.cron_age_sec}秒前` : `${Math.round(h.cron_age_sec / 60)}分前`;
  const bad = h.stale || h.cron_ok === false;
  return (<div className="card" style={{ borderLeft: `6px solid ${bad ? '#b3261e' : '#1a7a3d'}`, padding: '8px 12px' }}>
    <b style={{ color: bad ? '#b3261e' : '#1a7a3d' }}>{bad ? '⚠ 自動処理(Cron)が止まっている可能性があります' : '自動処理(Cron)は正常です'}</b>
    <span style={{ marginLeft: 12, fontSize: 13 }}>最終実行: {ago}{h.cron_ok === false && h.cron_error ? `（エラー: ${h.cron_error}）` : ''}　未送信の通知: {h.pending_notifications}件{h.failed_notifications ? `　送信失敗: ${h.failed_notifications}件` : ''}</span>
    {bad && <p style={{ margin: '6px 0 0', fontSize: 13 }}>時間切れの自動指名・パスとDiscord通知は、この自動処理で動いています。進行中なら、管理者が手動で進行してください。{h.running_sessions ? '（進行中のセッションがあります）' : ''}</p>}
  </div>);
}

export default function Admin() {
  const { state, picks, reload } = useDraft((s) => (s?.sessions?.some((x) => x.status === 'active' || x.status === 'bidding') ? 5000 : 30000));
  const [me, setMe] = useState(null); const [pin, setPin] = useState(''); const [msg, setMsg] = useState('');
  const [csvRows, setCsvRows] = useState(null); const [preview, setPreview] = useState(null);
  const [logs, setLogs] = useState([]);
  const [players, setPlayers] = useState([]);
  const [tab, setTabState] = useState(() => { try { return sessionStorage.getItem('kbs_admin_tab'); } catch { return null; } });
  const setTab = (t) => { setTabState(t); try { sessionStorage.setItem('kbs_admin_tab', t); } catch {} };
  const loadMe = () => api('/api/me').then(setMe).catch(() => setMe({}));
  useEffect(() => { loadMe(); }, []);
  useEffect(() => { if (me?.role === 'admin') api('/api/players').then(setPlayers).catch(() => {}); }, [me?.role, picks.length, state?.season?.id]);
  const run = async (fn, ok = '完了しました') => { try { const r = await fn(); setMsg(ok); reload(); return r; } catch (e) { setMsg(e.message); } };
  if (!me || !state) return <p>読み込み中…</p>;
  if (me.role !== 'admin') return (<div className="card"><h3>管理者ログイン</h3><div className="row">
    <input type="password" placeholder="管理者PIN" value={pin} onChange={(e) => setPin(e.target.value)} />
    <button onClick={() => run(async () => { const r = await api('/api/login', { method: 'POST', body: { admin: true, pin } }); setToken(r.token); await loadMe(); })}>ログイン</button></div><p className="err">{msg}</p></div>);
  const A = (p, body, method = 'POST') => api('/api/admin' + p, { method, body });
  const season = state.season;
  const anyRunning = state.sessions.some((x) => ['active', 'bidding', 'paused'].includes(x.status));
  const cur = tab || (anyRunning ? 'run' : 'prep');
  return (<>
    <div className="row" style={{ marginBottom: 8 }}>{TABS.map(([k, l]) => (<button key={k} className={cur === k ? '' : 'sub'} onClick={() => { setTab(k); setMsg(''); }}>{l}{k === 'run' && anyRunning ? ' ●' : ''}</button>))}
      {season && <span style={{ marginLeft: 8 }}>{season.name}</span>}</div>
    {msg && <p style={{ background: '#fffbe0', padding: 6 }}>{msg}</p>}
    <HealthBar />
    {!season && <div className="card"><button onClick={() => run(() => A('/seasons', { year: 2026 }), '2026年度を作成しました')}>2026年度を作成</button></div>}
    {season && (<>
      {cur === 'prep' && (<>
        <Checklist state={state} players={players} setTab={setTab} />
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


        <div className="card"><h3>指名順・持ち時間（セッション別）</h3>{state.sessions.map((s) => (<div key={s.id} className="row" style={{ marginBottom: 8 }}>
          <b>{s.label}</b><span className="badge">{STATUS_JA[s.status] || s.status}</span>
          <label>制限(分)<input type="number" size={4} style={{ width: 70 }} defaultValue={s.time_limit_min ?? ''} onBlur={(e) => run(() => A(`/sessions/${s.id}`, { time_limit_min: e.target.value }, 'PUT'))} /></label>
          <label>候補有時(分)<input type="number" style={{ width: 70 }} defaultValue={s.queue_time_limit_min ?? ''} onBlur={(e) => run(() => A(`/sessions/${s.id}`, { queue_time_limit_min: e.target.value }, 'PUT'))} /></label>
          <OrderEditor session={s} teams={state.teams} run={run} A={A} /></div>))}
          <small>「候補有時」は、候補リストを登録しているチームの持ち時間です（空欄なら通常と同じ）。</small></div>
        <RehearsalCard run={run} A={A} />
      </>)}
      {cur === 'run' && (<>
        {state.sessions.map((s) => <TurnPanel key={s.id} s={s} state={state} players={players} run={run} A={A} setMsg={setMsg} />)}
      </>)}
      {cur === 'fix' && <PicksPanel state={state} picks={picks} players={players} run={run} A={A} />}
      {cur === 'data' && (<>
      <div className="card"><h3>選手データ取込（CSV）</h3>
        <input type="file" accept=".csv" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; const rows = parseCsv(await f.text()); setCsvRows(rows); run(async () => setPreview(await A('/import/players/preview', { season_id: season.id, rows })), `${rows.length}行を読み込みました`); }} />
        {preview && <pre style={{ maxHeight: 200, overflow: 'auto' }}>{JSON.stringify(preview.summary || preview, null, 1).slice(0, 3000)}</pre>}
        {csvRows && <button onClick={() => run(() => A('/import/players/commit', { season_id: season.id, rows: csvRows }), '取込を確定しました')}>この内容で取込を確定</button>}</div>


        <StatsImport season={season} run={run} A={A} />
        <BulkStatus season={season} run={run} A={A} />
      </>)}
      {cur === 'log' && (<>
      <div className="card"><h3>ログ・バックアップ</h3><div className="row">
        <button className="sub" onClick={() => run(async () => setLogs((await api('/api/admin/logs')) || []))}>ログ表示</button>
        <button className="sub" onClick={() => run(() => A('/test-notification', {}), 'テスト通知を送りました')}>Discordテスト通知</button>
        <button className="sub" onClick={async () => { const d = await api('/api/admin/backup'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' })); a.download = `kbs-backup-${Date.now()}.json`; a.click(); }}>バックアップDL</button></div>
        <pre style={{ maxHeight: 200, overflow: 'auto' }}>{logs.map((l) => `${l.created_at} ${l.action} ${l.detail || ''}`).join('\n')}</pre></div>

      </>)}
    </>)}
  </>);
}
