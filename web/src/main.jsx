import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom';
import Board from './pages/Board.jsx';
import Players from './pages/Players.jsx';
import Play from './pages/Play.jsx';
import Admin from './pages/Admin.jsx';
import Teams from './pages/Teams.jsx';
import Lineup from './pages/Lineup.jsx';
import Export from './pages/Export.jsx';
import { rehearsalSeason, exitRehearsal } from './api.js';
import './style.css';

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <header className="nav">
      <b>KBS再分配ドラフト</b>
      <NavLink to="/">指名表</NavLink>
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
