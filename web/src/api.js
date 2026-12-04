// リハーサル: URLの ?season=ID を、このタブの間だけ覚える（本番のログイン情報とは別に保存する）
let SEASON = null;
try {
  const q = new URLSearchParams(window.location.search).get('season');
  if (q === 'off') sessionStorage.removeItem('kbs_season');
  else if (q) sessionStorage.setItem('kbs_season', q);
  SEASON = sessionStorage.getItem('kbs_season');
} catch {}
export const rehearsalSeason = () => SEASON;
const TOKEN_KEY = SEASON ? 'kbs_token_rehearsal' : 'kbs_token';
export const exitRehearsal = () => { try { sessionStorage.removeItem('kbs_season'); } catch {} window.location.href = '/'; };
const withSeason = (path) => (SEASON && /^\/api\/(state|players|picks|lineups)(\?|$)/.test(path) ? path + (path.includes('?') ? '&' : '?') + 'season=' + SEASON : path);
export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
export const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} };

// 送信中の表示: 書き込み系の通信の間は body.busy を付け、ボタンの二重押しを防ぐ
let pending = 0;
const listeners = new Set();
const setPending = (d) => {
  pending += d;
  try { document.body.classList.toggle('busy', pending > 0); } catch {}
  listeners.forEach((f) => f());
};
export const subscribePending = (f) => { listeners.add(f); return () => listeners.delete(f); };
export const getPending = () => pending;
try { document.addEventListener('click', (e) => { if (pending > 0 && e.target.closest && e.target.closest('button')) { e.stopPropagation(); e.preventDefault(); } }, true); } catch {}

export async function api(path, { method = 'GET', body } = {}) {
  if (method === 'GET') return rawApi(path, { method, body });
  setPending(1);
  try { return await rawApi(path, { method, body }); } finally { setTimeout(() => setPending(-1), 120); }
}

async function rawApi(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const t = getToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await fetch(withSeason(path), { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `エラー (${res.status})`);
  return data;
}
export const POS_COLOR = { 捕手: '#8ed4f7', 内野手: '#fbf0b4', 外野手: '#d3ebd0', 投手: '#ff5a4d' };
// 投手のうち中継ぎ・抑えはピンク系にする（先発・役割不明は赤系のまま）
export const RELIEF_COLOR = '#f9c6e0';
export const posColor = (p = '', role = '') => (p.includes('投手') && (role === '中継ぎ' || role === '抑え') ? RELIEF_COLOR : Object.entries(POS_COLOR).find(([k]) => p.includes(k))?.[1] || '#fff');
export const fmtTime = (ms) => ms ? new Date(ms).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';

// 元球団の色（塗りつぶし・文字）。ファーム球団は色なし
export const NPB_COLORS = {
  g: ['#F97709', '#000'], t: ['#FFE201', '#000'], c: ['#FF0000', '#000'], d: ['#002569', '#fff'], yb: ['#0091E1', '#000'], s: ['#98C145', '#000'],
  h: ['#FCC700', '#000'], bs: ['#A47B01', '#000'], f: ['#01609A', '#fff'], m: ['#000000', '#fff'], l: ['#051E46', '#fff'], e: ['#870010', '#fff'],
};
export const npbStyle = (code) => (NPB_COLORS[code] ? { background: NPB_COLORS[code][0], color: NPB_COLORS[code][1] } : {});
