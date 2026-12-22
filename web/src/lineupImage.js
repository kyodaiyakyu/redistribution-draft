// スタメン・投手陣を1枚のPNG画像にする（ブラウザのcanvasのみ使用）
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP","Noto Sans JP",sans-serif';

const textOn = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const y = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255));
  return y > 160 ? '#111' : '#fff';
};

/**
 * data: { title, teamName, owner, color, statLabel,
 *   batHead:[...], spHead:[...], rpHead:[...],
 *   bats:[{no,pos,name,team,stats:[...]}], sps:[{label,name,team,stats}], rps:[...], cl:{name,team,stats}|null, footer }
 */
export function drawLineup(canvas, data) {
  const W = 1840, PAD = 36, GAP = 28, HEAD = 150, ROW = 72, SC = 66; // SC: 成績1列の幅
  const TITLE = 40, COLH = 32, SEC = TITLE + COLH + 4; // 区画の見出し（区画名の帯 + 列名の帯）
  const colW = (W - PAD * 2 - GAP) / 2;
  const bench = data.bench || [];
  const leftH = SEC + data.bats.length * ROW + (bench.length ? 10 + SEC + bench.length * ROW : 0);
  const rightH = 3 * SEC + (data.sps.length + data.rps.length + 1) * ROW + 3 * 10;
  const H = HEAD + 24 + Math.max(leftH, rightH) + 70;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const color = data.color || '#1d5139';

  g.fillStyle = '#f5f6f8'; g.fillRect(0, 0, W, H);
  g.fillStyle = color; g.fillRect(0, 0, W, HEAD);
  g.fillStyle = textOn(color);
  g.textBaseline = 'middle';
  g.font = `600 26px ${FONT}`; g.fillText(data.title || '', PAD, 40);
  g.font = `700 58px ${FONT}`; g.fillText(data.teamName || '', PAD, 98);
  g.textAlign = 'right';
  if (data.owner) { g.font = `400 24px ${FONT}`; g.fillText(`オーナー: ${data.owner}`, W - PAD, 98); }
  if (data.statLabel) { g.font = `600 24px ${FONT}`; g.fillText(data.statLabel, W - PAD, 40); }
  g.textAlign = 'left';

  const left = PAD, right = PAD + colW + GAP;
  const top = HEAD + 24;
  const fit = (t, max, size, weight) => { // 幅に収まるまで文字を小さくする
    let sz = size; g.font = `${weight} ${sz}px ${FONT}`;
    while (g.measureText(t).width > max && sz > 12) { sz -= 1; g.font = `${weight} ${sz}px ${FONT}`; }
    return sz;
  };
  // 左側の文字列の列（区画の種類ごとの幅）。残りの幅が選手名の列になる
  const textCols = (kind, ncols) => {
    const fixed = kind === 'bat' ? [['打順', 80], ['守備', 72]] : kind === 'bench' ? [['枠', 80], ['役割', 72]] : [['役割', 90]];
    const used = fixed.reduce((n, c) => n + c[1], 0);
    return [...fixed, ['選手（元球団）', colW - used - ncols * SC]];
  };
  const vlines = (x, y, h, cols, ncols, stroke) => { // 列の境目の縦線
    g.strokeStyle = stroke; g.lineWidth = 1; g.beginPath();
    let cx = x;
    [...cols.map((c) => c[1]), ...Array(ncols).fill(SC)].slice(0, -1).forEach((w) => {
      cx += w; g.moveTo(Math.round(cx) + 0.5, y); g.lineTo(Math.round(cx) + 0.5, y + h);
    });
    g.stroke();
  };
  const section = (x, y, label, head, kind) => {
    const n = head?.length || 0, cols = textCols(kind, n);
    g.textBaseline = 'middle';
    g.fillStyle = '#222'; g.fillRect(x, y, colW, TITLE);
    g.fillStyle = '#fff'; g.font = `700 22px ${FONT}`; g.textAlign = 'left'; g.fillText(label, x + 14, y + TITLE / 2 + 1);
    const hy = y + TITLE;
    g.fillStyle = '#e3e6eb'; g.fillRect(x, hy, colW, COLH);
    vlines(x, hy, COLH, cols, n, '#c3c7cf');
    g.fillStyle = '#444'; g.textAlign = 'center';
    let cx = x;
    [...cols, ...(head || []).map((h) => [h, SC])].forEach(([h, w]) => {
      fit(h, w - 6, 15, 600); g.fillText(h, cx + w / 2, hy + COLH / 2 + 1); cx += w;
    });
    g.textAlign = 'left';
  };
  const row = (x, y, i, o, kind) => {
    const h = ROW - 4, n = o.stats?.length || 0, cols = textCols(kind, n);
    g.fillStyle = i % 2 ? '#eef0f4' : '#fff'; g.fillRect(x, y, colW, h);
    g.strokeStyle = '#d6d9e0'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, colW - 1, h - 1);
    vlines(x, y, h, cols, n, '#d6d9e0');
    const cy = y + h / 2;
    g.textBaseline = 'middle'; g.textAlign = 'center'; // 文字列はセルの中央揃え
    let cx = x;
    const cell = (text, w, size, weight, fill, dy = 0) => {
      g.fillStyle = fill; fit(text, w - 12, size, weight); g.fillText(text, cx + w / 2, cy + dy + 1);
    };
    if (kind === 'bat') { cell(String(o.no), cols[0][1], 30, 700, color); cx += cols[0][1]; }
    else { cell(o.label || '', cols[0][1], 20, 400, '#666'); cx += cols[0][1]; }
    if (kind !== 'pit') { cell(o.pos || '', cols[1][1], kind === 'bat' ? 28 : 24, 700, '#111'); cx += cols[1][1]; }
    const nw = cols[cols.length - 1][1];
    cell(o.name || '（未設定）', nw, 28, 700, o.name ? '#111' : '#999', o.team ? -11 : 0);
    if (o.team) cell(o.team, nw, 16, 400, '#666', 18);
    cx += nw;
    g.textAlign = 'right'; g.fillStyle = '#111'; // 数値はセルの右揃え
    (o.stats || []).forEach((v) => { fit(v || '', SC - 10, 21, 500); g.fillText(v || '', cx + SC - 6, cy + 1); cx += SC; });
    g.textAlign = 'left';
  };

  section(left, top, 'STARTING LINEUP　スタメン', data.batHead, 'bat');
  data.bats.forEach((b, i) => row(left, top + SEC + i * ROW, i, b, 'bat'));
  if (bench.length) {
    const by = top + SEC + data.bats.length * ROW + 10;
    section(left, by, 'BENCH　ベンチ入り', data.batHead, 'bench');
    bench.forEach((b, i) => row(left, by + SEC + i * ROW, i, b, 'bench'));
  }

  let y = top;
  const pitchers = (label, list, head) => {
    section(right, y, label, head, 'pit'); y += SEC;
    list.forEach((p, i) => { row(right, y, i, p, 'pit'); y += ROW; });
    y += 10;
  };
  pitchers('STARTERS　先発ローテーション', data.sps, data.spHead);
  pitchers('RELIEVERS　中継ぎ', data.rps, data.rpHead);
  pitchers('CLOSER　抑え', [{ label: '抑え', name: data.cl?.name, team: data.cl?.team, stats: data.cl?.stats }], data.rpHead);

  g.fillStyle = '#666'; g.font = `400 20px ${FONT}`; g.textAlign = 'right';
  g.fillText(data.footer || '', W - PAD, H - 30);
  g.textAlign = 'left';
  return canvas;
}

export const canvasToBlob = (canvas) => new Promise((res) => canvas.toBlob(res, 'image/png'));
