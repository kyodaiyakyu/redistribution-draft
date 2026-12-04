// ドラフト結果のExcel出力（ブラウザ・Node両対応）
const POS_FILL = { 投手: 'FFFF8888', 捕手: 'FFADD8E6', 内野手: 'FFFFFF66', 外野手: 'FF90EE90' };
const TEAMS = { g: '巨人', t: '阪神', yb: 'DeNA', c: '広島', d: '中日', s: 'ヤクルト', h: 'ソフトバンク', f: '日本ハム', e: '楽天', l: '西武', m: 'ロッテ', bs: 'オリックス', v: 'ハヤテ', a: 'オイシックス' };
const METHOD = { manual: '指名', auto_queue: '自動(候補)', pass_timeout: 'パス(時間切れ)', pass_limit: 'パス(上限)', bid: '1位入札', admin: '管理者' };
const thin = { style: 'thin', color: { argb: 'FFBBBBBB' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const sheetName = (s) => s.replace(/[\\/?*[\]:]/g, '').slice(0, 31);

export async function buildWorkbook(ExcelJS, { state, picks, players }) {
  const wb = new ExcelJS.Workbook();
  const teams = state.teams;
  const team = Object.fromEntries(teams.map((t) => [t.id, t]));
  const byPlayer = Object.fromEntries(players.map((p) => [p.id, p]));
  const head = (ws, row) => { row.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A73E8' } }; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = border; }); };

  const sum = wb.addWorksheet('チーム集計');
  // 1) セッション別の全体指名表
  for (const s of state.sessions) {
    const ws = wb.addWorksheet(sheetName(s.label));
    const order = s.order?.length ? s.order : teams.map((t) => t.id);
    ws.addRow(['巡目', ...order.map((id) => team[id]?.name || id)]);
    head(ws, ws.getRow(1));
    const sp = picks.filter((p) => p.session_id === s.id);
    const rounds = Math.max(0, ...sp.map((p) => p.round));
    for (let r = 1; r <= rounds; r++) {
      const row = ws.addRow([r, ...order.map((id) => { const p = sp.find((x) => x.round === r && x.season_team_id === id); return p ? (p.player_name || 'パス') : ''; })]);
      row.eachCell((c, i) => {
        c.border = border; c.alignment = { horizontal: i === 1 ? 'center' : 'left' };
        if (i > 1) { const p = sp.find((x) => x.round === r && x.season_team_id === order[i - 2]); if (p?.player_name && POS_FILL[p.position]) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: POS_FILL[p.position] } }; }
      });
    }
    ws.getColumn(1).width = 7; order.forEach((_, i) => { ws.getColumn(i + 2).width = 18; });
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }];
  }

  // 2) チーム別シート（指名一覧・年俸・キャップ残）
  const sessionLabel = Object.fromEntries(state.sessions.map((s) => [s.id, s.label]));
  const cap = state.season.salary_cap;
  sum.addRow(['チーム', '支配下', '育成', '総年俸(万円)', `キャップ残(${cap})`]); head(sum, sum.getRow(1));
  for (const t of teams) {
    const tp = picks.filter((p) => p.season_team_id === t.id && p.player_name);
    const ws = wb.addWorksheet(sheetName(t.name));
    ws.addRow([t.name, `担当: ${t.owner_name || ''}`]); ws.getRow(1).font = { bold: true, size: 14 };
    ws.addRow(['セッション', '巡目', '選手', '守備', '元球団', '区分', '年俸(万円)', '方法']); head(ws, ws.getRow(2));
    let sh = 0, ik = 0, capSal = 0;
    for (const p of tp) {
      const pl = byPlayer[p.season_player_id] || {};
      const isIk = p.roster_class === 'ikusei';
      isIk ? ik++ : sh++;
      const s = state.sessions.find((x) => x.id === p.session_id);
      if (s?.cap_applies) capSal += p.salary_at_pick || 0;
      const row = ws.addRow([sessionLabel[p.session_id], p.round, p.player_name, p.position, TEAMS[p.npb_team_code] || p.npb_team_code || '', `${pl.pool === 'newcomer' ? '新加入' : '再分配'}/${isIk ? '育成' : '支配下'}`, p.salary_at_pick || 0, METHOD[p.method] || p.method]);
      row.eachCell((c) => { c.border = border; if (POS_FILL[p.position]) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: POS_FILL[p.position] } }; });
    }
    ws.addRow([]); ws.addRow(['支配下', sh, '育成', ik, '再分配支配下の年俸合計', capSal, 'キャップ残', cap - capSal]);
    [16, 7, 16, 8, 14, 14, 12, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    sum.addRow([t.name, sh, ik, capSal, cap - capSal]).eachCell((c) => { c.border = border; });
  }
  [18, 9, 9, 14, 16].forEach((w, i) => { sum.getColumn(i + 1).width = w; });
  return wb;
}
