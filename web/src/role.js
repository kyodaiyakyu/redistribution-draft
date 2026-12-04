// 投手の役割を成績から推定する（NPB公式の個人成績には先発数が無いため）。
// 先発: 1登板あたり平均3.5回以上 または 完投あり / 抑え: セーブ10以上 / それ以外: 中継ぎ
export const ROLES = ['先発', '中継ぎ', '抑え'];

const ipToOuts = (v) => {
  if (v == null || v === '') return 0;
  const s = String(v).replace(/,/g, '').trim();
  const m = s.match(/^(\d+)(?:[. ]\s*(\d)(?:\/3)?)?$/);
  if (!m) return Math.round((parseFloat(s) || 0) * 3);
  return Number(m[1]) * 3 + Number(m[2] || 0);
};
const n = (v) => Number(String(v ?? 0).replace(/,/g, '')) || 0;

export function pitcherRole(d) {
  if (!d || n(d['登板']) === 0) return '';
  const g = n(d['登板']);
  const avg = ipToOuts(d['投球回']) / 3 / g;
  if (n(d['セーブ']) >= 10) return '抑え';
  if (n(d['完投']) > 0 || avg >= 3.5) return '先発';
  return '中継ぎ';
}

/** 1軍成績を優先し、無ければファーム成績から判定 */
export function roleOf(statsMap, playerId) {
  return pitcherRole(statsMap[`${playerId}|first|pitching`]) || pitcherRole(statsMap[`${playerId}|farm|pitching`]);
}
