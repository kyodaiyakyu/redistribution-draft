// スタメン画面・画像に出す成績の項目。[表示名, 成績データのキー]（キーがnullのものは計算）
export const BAT_COLS = [['打席数', '打席'], ['打率', '打率'], ['本塁打', '本塁打'], ['盗塁', '盗塁'], ['出塁率', '出塁率'], ['長打率', '長打率'], ['OPS', null]];
export const SP_COLS = [['登板数', '登板'], ['投球回', '投球回'], ['勝利', '勝利'], ['敗北', '敗北'], ['奪三振', '三振'], ['四球', '四球'], ['防御率', '防御率'], ['WHIP', 'WHIP'], ['K-BB%', 'K-BB%']];
export const RP_COLS = [['登板数', '登板'], ['投球回', '投球回'], ['セーブ', 'セーブ'], ['ホールド', 'ホールド'], ['奪三振', '三振'], ['四球', '四球'], ['防御率', '防御率'], ['WHIP', 'WHIP'], ['K-BB%', 'K-BB%']];

const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isNaN(n) ? null : n; };

/** OPS = 出塁率 + 長打率（3桁。1未満は先頭の0を省く） */
export function opsOf(d) {
  const a = num(d?.['出塁率']), b = num(d?.['長打率']);
  if (a == null || b == null) return '';
  const v = (a + b).toFixed(3);
  return v.startsWith('0') ? v.slice(1) : v;
}

// 率(%)の項目は単位を付ける（取り込み時は百分率の数値で保存されている）
const fmt = (key, v) => (key.endsWith('%') && !v.includes('%') && !Number.isNaN(parseFloat(v)) ? `${v}%` : v);

/** 成績データ d から cols の順に表示用の文字列を返す（成績が無ければ全て空欄） */
export function statValues(cols, d) {
  if (!d) return cols.map(() => '');
  return cols.map(([, key]) => (key == null ? opsOf(d) : (d[key] ?? '') === '' ? '' : fmt(key, String(d[key]))));
}

/** 成績の年度の選択肢。昨年度＝ドラフト対象シーズン、今シーズン＝その翌年（シーズン中に取り込む成績） */
export const statYears = (year) => [
  { key: 'last', label: `昨年度成績（${year}年）`, year },
  { key: 'now', label: `今シーズン成績（${year + 1}年）`, year: year + 1 },
];
