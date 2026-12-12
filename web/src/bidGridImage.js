// 1巡目指名の一覧（4×3）を1枚のPNG画像にする（ブラウザのcanvasのみ使用）
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP","Noto Sans JP",sans-serif';
const KBS_FONT = '"Arial Black","Helvetica Neue",Arial,"Hiragino Sans",sans-serif';
const RED = '#d6001c';

// 文字を描いて見た目の左右の中心を測る（斜体・縁取りで枠の中心とずれるため）
function inkCenterShift(text, font, lineWidth) {
  const c = document.createElement('canvas'); c.width = 900; c.height = 360;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = font; g.lineWidth = lineWidth; g.lineJoin = 'round';
  const x0 = 100; const w = g.measureText(text).width;
  g.fillText(text, x0, 250); g.strokeText(text, x0, 250);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let lo = c.width, hi = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 40) { if (x < lo) lo = x; if (x > hi) hi = x; }
  return hi < 0 ? 0 : (lo + hi) / 2 - (x0 + w / 2);
}

/**
 * data: { title, cells: [{ team, short, color, tag, name, pos, from }] (12個, 左上から右へ・下へ) }
 */
export function drawBidGrid(canvas, data) {
  const COLS = 3, PAD = 36, GAP = 22, CW = 500, CH = 190, HEAD = 78, KB = 170;
  const rows = Math.ceil(data.cells.length / COLS);
  const W = PAD * 2 + COLS * CW + (COLS - 1) * GAP;
  const H = HEAD + rows * CH + (rows - 1) * GAP + KB + PAD;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillStyle = '#111'; g.font = `700 32px ${FONT}`; g.fillText(data.title || '', PAD, PAD + 8);
  const fit = (t, max, size, weight) => { let sz = size; g.font = `${weight} ${sz}px ${FONT}`; while (g.measureText(t).width > max && sz > 10) { sz -= 1; g.font = `${weight} ${sz}px ${FONT}`; } return sz; };
  // 選手名・チーム名の文字サイズは、全チームの中でいちばん小さくなる値にそろえる
  const nameMax = CW - 44 - 14;
  let nameSz = 46;
  data.cells.forEach((c) => { if (!c.name) return; g.font = `700 ${nameSz}px ${FONT}`; while (g.measureText(c.name).width > nameMax && nameSz > 10) { nameSz -= 1; g.font = `700 ${nameSz}px ${FONT}`; } });
  let teamSz = 22;
  const teamMax = (c, tx, tagW) => CW - (tx - 0) - tagW - 14;
  data.cells.forEach((c) => { const short = c.short || ''; g.font = `900 20px ${FONT}`; const sw = Math.max(58, g.measureText(short).width + 20); const tx = 14 + sw + 10; const tagW = c.tag ? 70 : 0; g.font = `700 ${teamSz}px ${FONT}`; while (g.measureText(c.team || '').width > teamMax(c, tx, tagW) && teamSz > 10) { teamSz -= 1; g.font = `700 ${teamSz}px ${FONT}`; } });
  data.cells.forEach((c, i) => {
    const x = PAD + (i % COLS) * (CW + GAP); const y = HEAD + Math.floor(i / COLS) * (CH + GAP);
    g.fillStyle = '#fff'; g.fillRect(x, y, CW, CH);
    g.strokeStyle = '#cfd5db'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, CW - 2, CH - 2);
    // ロゴ（チームカラーに白抜きの略称）
    const short = c.short || '';
    const lh = 36; const lw = Math.max(58, 0);
    g.font = `900 20px ${FONT}`; const sw = Math.max(lw, g.measureText(short).width + 20);
    g.fillStyle = c.color || '#1d5139'; g.fillRect(x + 14, y + 14, sw, lh);
    g.fillStyle = '#fff'; g.textAlign = 'center'; fit(short, sw - 10, 20, 900); g.fillText(short, x + 14 + sw / 2, y + 14 + lh / 2 + 1);
    g.textAlign = 'left'; g.fillStyle = '#111';
    const tagW = c.tag ? 70 : 0;
    const tx = x + 14 + sw + 10;
    g.font = `700 ${teamSz}px ${FONT}`; g.fillText(c.team || '', tx, y + 14 + lh / 2 + 1);
    if (c.tag) { g.fillStyle = RED; g.font = `700 20px ${FONT}`; g.textAlign = 'right'; g.fillText(c.tag, x + CW - 14, y + 14 + lh / 2 + 1); g.textAlign = 'left'; }
    if (c.name) {
      g.fillStyle = '#111'; g.font = `700 ${nameSz}px ${FONT}`; g.fillText(c.name, x + 44, y + 100);
      g.fillStyle = '#444'; g.font = `400 22px ${FONT}`; g.fillText(c.pos || '', x + 44, y + 140); g.fillText(c.from || '', x + 44, y + 168);
    } else { g.fillStyle = '#888'; g.font = `400 22px ${FONT}`; g.fillText('指名なし', x + 44, y + 110); }
  });
  // 下の帯: KBS（見た目の中心を画像の中央にそろえる）
  const font = `italic 900 120px ${KBS_FONT}`;
  const sh = inkCenterShift('KBS', font, 6);
  g.font = font; g.lineWidth = 6; g.lineJoin = 'round'; g.fillStyle = RED; g.strokeStyle = RED; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const cx = W / 2 - sh; const by = H - PAD - 20;
  g.fillText('KBS', cx, by); g.strokeText('KBS', cx, by);
  return canvas;
}
