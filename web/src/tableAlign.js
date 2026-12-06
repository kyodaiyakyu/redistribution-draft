// 表の文字揃え: 文字列は中央、数値は右、割合（12/70 や 50% など）は中央
// 画面ごとに指定せず、セルの中身から自動で決める（表が描き直されても付け直す）
const NUM = /^[+\-−▲△]?(\d[\d,]*)?\.?\d+(万円|万|円)?$/;

function kind(td) {
  if (td.querySelector('input,select,textarea,button')) return null; // 入力欄・ボタンのセルは触らない
  const t = td.textContent.trim();
  if (NUM.test(t)) return 'num';
  return 'txt'; // 文字列・割合（/ や %）・空欄はすべて中央
}

function apply(root) {
  for (const td of root.querySelectorAll('td')) {
    const k = kind(td);
    if (k == null) { if (td.dataset.a) delete td.dataset.a; continue; }
    if (td.dataset.a !== k) td.dataset.a = k;
  }
}

let queued = false;
export function startTableAlign() {
  const run = () => { queued = false; apply(document.body); };
  const obs = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); } });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  run();
}
