import React, { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom';
import Board from './pages/Board.jsx';
import Players from './pages/Players.jsx';
import Play from './pages/Play.jsx';
import Admin from './pages/Admin.jsx';
import Teams from './pages/Teams.jsx';
import Lineup from './pages/Lineup.jsx';
import Export from './pages/Export.jsx';
import Live from './pages/Live.jsx';
import { rehearsalSeason, exitRehearsal, subscribePending, getPending } from './api.js';
import './style.css';
import { startTableAlign } from './tableAlign.js';

// 通知を受け取るための Service Worker（キャッシュはしない）
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

startTableAlign();

// iOS Safari で :active（押している間の色）を効かせる
document.addEventListener('touchstart', () => {}, { passive: true });

function Sending() {
  const n = useSyncExternalStore(subscribePending, getPending);
  return n > 0 ? <div className="sending" role="status"><span className="spin" aria-hidden="true" />送信中…</div> : null;
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <Sending />
    <header className="nav">
      <b><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#fff"/><path d="M5.2 4.6c3.2 2.6 3.2 12.2 0 14.8M18.8 4.6c-3.2 2.6-3.2 12.2 0 14.8" fill="none" stroke="#c2272d" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="1.6 2.2"/></svg>KBS再分配ドラフト</b>
      <NavLink to="/">指名表</NavLink>
      <NavLink to="/live">ライブ</NavLink>
      <NavLink to="/players">選手一覧</NavLink>
      <NavLink to="/teams">チーム構成</NavLink>
      <NavLink to="/lineup">スタメン</NavLink>
      <NavLink to="/play">チーム操作</NavLink>
      <NavLink to="/export">出力</NavLink>
      <NavLink to="/admin">管理</NavLink>
    </header>
    {rehearsalSeason() && <div style={{ background: '#ff9800', color: '#000', padding: '6px 12px', fontWeight: 'bold' }}>リハーサル中です（本番ではありません。通知は送られません） <button className="sub" onClick={exitRehearsal}>本番に戻る</button></div>}
    <main>
      <Routes>
        <Route path="/" element={<Board />} />
        <Route path="/live" element={<Live />} />
        <Route path="/players" element={<Players />} />
        <Route path="/teams" element={<Teams />} />
        <Route path="/lineup" element={<Lineup />} />
        <Route path="/play" element={<Play />} />
        <Route path="/export" element={<Export />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
    </main>
  </BrowserRouter>
);
