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
  const W = 1700, PAD = 36, GAP = 28, HEAD = 150, ROW = 64, SC = 64; // SC: 成績1列の幅
  const colW = (W - PAD * 2 - GAP) / 2;
  const bench = data.bench || [];
  const leftH = 46 + data.bats.length * ROW + (bench.length ? 10 + 46 + bench.length * ROW : 0);
  const rightH = 3 * 46 + (data.sps.length + data.rps.length + 1) * ROW + 3 * 10;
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
  const section = (x, y, label, head) => {
    g.fillStyle = '#222'; g.fillRect(x, y, colW, 40);
    g.fillStyle = '#fff'; g.font = `700 22px ${FONT}`; g.textAlign = 'left'; g.fillText(label, x + 14, y + 21);
    if (head?.length) {
      g.font = `600 15px ${FONT}`; g.textAlign = 'center'; g.fillStyle = '#d8e3dc';
      head.forEach((h, k) => g.fillText(h, x + colW - 8 - (head.length - k) * SC + SC / 2, y + 21));
      g.textAlign = 'left';
    }
  };
  const row = (x, y, i, o) => {
    g.fillStyle = i % 2 ? '#eef0f4' : '#fff'; g.fillRect(x, y, colW, ROW - 4);
    g.strokeStyle = '#d6d9e0'; g.strokeRect(x + 0.5, y + 0.5, colW - 1, ROW - 5);
    const cy = y + (ROW - 4) / 2;
    g.textBaseline = 'middle';
    if (o.no != null) { g.fillStyle = color; g.font = `700 30px ${FONT}`; g.textAlign = 'center'; g.fillText(String(o.no), x + 30, cy + 1); }
    if (o.pos != null) { g.fillStyle = '#111'; g.font = `700 ${o.no != null ? 28 : 24}px ${FONT}`; g.textAlign = 'center'; g.fillText(o.pos, x + (o.no != null ? 86 : 112), cy + 1); }
    if (o.label) { g.fillStyle = '#666'; g.font = `400 20px ${FONT}`; g.textAlign = 'left'; g.fillText(o.label, x + 14, cy + 1); }
    const nx = x + (o.no != null ? 130 : o.pos != null ? 152 : 100);
    const ncols = o.stats?.length || 0;
    const nameMax = x + colW - 8 - ncols * SC - 10 - nx;
    g.textAlign = 'left';
    g.fillStyle = o.name ? '#111' : '#999';
    const nm = o.name || '（未設定）';
    fit(nm, nameMax, 28, 700); g.fillText(nm, nx, cy - (o.team ? 8 : 0) + 1);
    if (o.team) { g.fillStyle = '#666'; g.font = `400 16px ${FONT}`; g.fillText(o.team, nx, cy + 17); }
    g.textAlign = 'center'; g.fillStyle = '#111';
    (o.stats || []).forEach((v, k) => {
      const cx = x + colW - 8 - (ncols - k) * SC + SC / 2;
      fit(v || '', SC - 6, 21, 500); g.fillText(v || '', cx, cy + 1);
    });
    g.textAlign = 'left';
  };

  section(left, top, 'STARTING LINEUP　スタメン', data.batHead);
  data.bats.forEach((b, i) => row(left, top + 46 + i * ROW, i, b));
  if (bench.length) {
    const by = top + 46 + data.bats.length * ROW + 10;
    section(left, by, 'BENCH　ベンチ入り', data.batHead);
    bench.forEach((b, i) => row(left, by + 46 + i * ROW, i, b));
  }

  let y = top;
  const pitchers = (label, list, head) => {
    section(right, y, label, head); y += 46;
    list.forEach((p, i) => { row(right, y, i, p); y += ROW; });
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
