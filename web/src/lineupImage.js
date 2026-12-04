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
 * data: { title, teamName, owner, color, bats:[{no,pos,name,team}], sps:[{label,name,team}], rps:[...], cl:{name,team}|null, footer }
 */
export function drawLineup(canvas, data) {
  const W = 1080, PAD = 40, HEAD = 150, ROW = 62;
  const leftH = 46 + data.bats.length * ROW;
  const rightH = 3 * 46 + (data.sps.length + data.rps.length + 1) * ROW + 3 * 10;
  const H = HEAD + 24 + Math.max(leftH, rightH) + 70;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const color = data.color || '#1d5139';

  g.fillStyle = '#f5f6f8'; g.fillRect(0, 0, W, H);
  // ヘッダ
  g.fillStyle = color; g.fillRect(0, 0, W, HEAD);
  g.fillStyle = textOn(color);
  g.textBaseline = 'middle';
  g.font = `600 26px ${FONT}`; g.fillText(data.title || '', PAD, 40);
  g.font = `700 58px ${FONT}`; g.fillText(data.teamName || '', PAD, 98);
  if (data.owner) { g.font = `400 24px ${FONT}`; g.textAlign = 'right'; g.fillText(`オーナー: ${data.owner}`, W - PAD, 98); g.textAlign = 'left'; }

  const colW = (W - PAD * 2 - 30) / 2;
  const left = PAD, right = PAD + colW + 30;
  const top = HEAD + 24;
  const section = (x, y, label) => {
    g.fillStyle = '#222'; g.fillRect(x, y, colW, 40);
    g.fillStyle = '#fff'; g.font = `700 24px ${FONT}`; g.fillText(label, x + 14, y + 21);
  };
  const row = (x, y, i, cells) => {
    g.fillStyle = i % 2 ? '#eef0f4' : '#fff'; g.fillRect(x, y, colW, ROW - 4);
    g.strokeStyle = '#d6d9e0'; g.strokeRect(x + 0.5, y + 0.5, colW - 1, ROW - 5);
    cells.forEach((c) => {
      g.fillStyle = c.fill || '#111'; g.font = `${c.weight || 500} ${c.size || 28}px ${FONT}`;
      g.textAlign = c.align || 'left';
      let t = c.text || '';
      const max = c.max || 400;
      while (g.measureText(t).width > max && t.length > 1) t = t.slice(0, -1);
      g.fillText(t === c.text ? t : t + '…', x + c.x, y + (ROW - 4) / 2 + 1);
    });
    g.textAlign = 'left';
  };

  // 打順
  section(left, top, 'STARTING LINEUP　スタメン');
  data.bats.forEach((b, i) => {
    const y = top + 46 + i * ROW;
    row(left, y, i, [
      { text: String(b.no), x: 34, size: 30, weight: 700, align: 'center', fill: color === '#ffffff' ? '#111' : color },
      { text: b.pos || '', x: 100, size: 28, weight: 700, align: 'center' },
      { text: b.name || '（未設定）', x: 150, size: 30, weight: 700, max: colW - 150 - 120, fill: b.name ? '#111' : '#999' },
      { text: b.team || '', x: colW - 14, size: 20, align: 'right', fill: '#666', max: 110 },
    ]);
  });

  // 投手陣
  let y = top;
  const pitchers = (label, list) => {
    section(right, y, label); y += 46;
    list.forEach((p, i) => {
      row(right, y, i, [
        { text: p.label, x: 14, size: 20, fill: '#666', max: 90 },
        { text: p.name || '（未設定）', x: 110, size: 28, weight: 700, max: colW - 110 - 120, fill: p.name ? '#111' : '#999' },
        { text: p.team || '', x: colW - 14, size: 20, align: 'right', fill: '#666', max: 110 },
      ]);
      y += ROW;
    });
    y += 10;
  };
  pitchers('STARTERS　先発ローテーション', data.sps);
  pitchers('RELIEVERS　中継ぎ', data.rps);
  pitchers('CLOSER　抑え', [{ label: '抑え', name: data.cl?.name, team: data.cl?.team }]);

  g.fillStyle = '#666'; g.font = `400 20px ${FONT}`; g.textAlign = 'right';
  g.fillText(data.footer || '', W - PAD, H - 30);
  g.textAlign = 'left';
  return canvas;
}

export const canvasToBlob = (canvas) => new Promise((res) => canvas.toBlob(res, 'image/png'));
