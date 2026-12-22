import React, { useState } from 'react';
import { api } from '../api.js';

/** チームのDiscordメンション先（複数人）。追加・削除は1件ずつすぐ保存する */
export default function DiscordIds({ value, onChanged }) {
  const ids = String(value || '').split(/[\s,、，]+/).filter(Boolean);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const send = async (body, done) => {
    try { await api('/api/me/discord', { method: 'POST', body }); setMsg(done); if (body.add) setText(''); await onChanged(); }
    catch (e) { setMsg(e.message); }
  };
  return (<div className="card">
    <b>Discordのメンション先（{ids.length}人）</b>
    <p className="muted">チームを複数人で操作している場合は、全員のユーザーIDを追加してください。手番開始と締切前の通知で、全員にメンションします。</p>
    {!!ids.length && <ul className="dids">{ids.map((id) => (
      <li key={id}>{id}<button type="button" className="sub" aria-label={`${id}を削除`} onClick={() => { if (window.confirm(`Discord ID ${id} を削除しますか？`)) send({ remove: id }, '削除しました'); }}>削除</button></li>))}</ul>}
    <form className="dadd" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ add: text }, '追加しました'); }}>
      <input inputMode="numeric" placeholder="Discord ユーザーID" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" disabled={!text.trim()}>追加</button>
    </form>
    {msg && <p className="muted">{msg}</p>}
    <p className="muted">IDの調べ方: Discordの設定 → 詳細設定 → 開発者モードをオン → 自分の名前を右クリック（スマホはプロフィールの「︙」）→「ユーザーIDをコピー」</p>
  </div>);
}
