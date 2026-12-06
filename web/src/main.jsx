import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom';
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

const MENU = [['/', '指名表'], ['/live', 'ライブ'], ['/players', '選手一覧'], ['/teams', 'チーム構成'], ['/lineup', 'スタメン'], ['/play', 'チーム操作'], ['/export', '出力'], ['/admin', '管理']];

// 上部バー: タイトルとハンバーガーメニュー（メニューは開いたときだけ表示）
function Nav() {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('top'); // どちらのボタンから開いたか（メニューの出る位置が変わる）
  const toggle = (f) => { setFrom(f); setOpen((v) => (v && from === f ? false : true)); };
  const loc = useLocation();
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const cur = (MENU.find(([to]) => (to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(to))) || [])[1];
  return (
    <header className="nav">
      <b><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#fff"/><path d="M5.2 4.6c3.2 2.6 3.2 12.2 0 14.8M18.8 4.6c-3.2 2.6-3.2 12.2 0 14.8" fill="none" stroke="#c2272d" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="1.6 2.2"/></svg><span>KBS再分配ドラフト</span></b>
      {cur && <span className="nav-cur">{cur}</span>}
      <button className="nav-btn" aria-label="メニュー" aria-expanded={open} aria-controls="nav-menu" onClick={() => toggle('top')}>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          {open && from === 'top' ? <path d="M5 5l14 14M19 5L5 19" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      <button className="nav-fab" aria-label="メニュー" aria-expanded={open} aria-controls="nav-menu" onClick={() => toggle('fab')}>
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          {open && from === 'fab' ? <path d="M5 5l14 14M19 5L5 19" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
      <nav id="nav-menu" className={`nav-menu${open ? ' open' : ''}${from === 'fab' ? ' from-fab' : ''}`}>
        {MENU.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>)}
      </nav>
    </header>
  );
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <Sending />
    <Nav />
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
