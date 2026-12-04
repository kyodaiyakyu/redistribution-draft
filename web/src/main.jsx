import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink } from 'react-router-dom';
import Board from './pages/Board.jsx';
import Players from './pages/Players.jsx';
import Play from './pages/Play.jsx';
import Admin from './pages/Admin.jsx';
import Export from './pages/Export.jsx';
import './style.css';

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <header className="nav">
      <b>KBS再分配ドラフト</b>
      <NavLink to="/">指名表</NavLink>
      <NavLink to="/players">選手一覧</NavLink>
      <NavLink to="/play">チーム操作</NavLink>
      <NavLink to="/export">出力</NavLink>
      <NavLink to="/admin">管理</NavLink>
    </header>
    <main>
      <Routes>
        <Route path="/" element={<Board />} />
        <Route path="/players" element={<Players />} />
        <Route path="/play" element={<Play />} />
        <Route path="/export" element={<Export />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
    </main>
  </BrowserRouter>
);
