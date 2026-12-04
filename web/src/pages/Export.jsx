import React, { useState } from 'react';
import { api } from '../api.js';
import { buildWorkbook } from '../exportXlsx.js';

export default function Export() {
  const [msg, setMsg] = useState('');
  const run = async () => {
    try {
      setMsg('作成中…');
      const [state, picks, players] = await Promise.all([api('/api/state'), api('/api/picks'), api('/api/players')]);
      if (!state.season) throw new Error('シーズンがありません');
      const ExcelJS = (await import('exceljs')).default;
      const wb = await buildWorkbook(ExcelJS, { state, picks, players });
      const buf = await wb.xlsx.writeBuffer();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `KBS再分配ドラフト${state.season.year}_結果.xlsx`; a.click();
      setMsg('ダウンロードしました');
    } catch (e) { setMsg(e.message); }
  };
  return (<div className="card"><h3>結果のExcel出力</h3>
    <p>セッション別の全体指名表（守備ごとに色分け）、チーム集計、チーム別シート（年俸・キャップ残つき）を出力します。ドラフト途中でも、その時点の内容で出力できます。</p>
    <button onClick={run}>Excelをダウンロード</button> <span>{msg}</span></div>);
}
