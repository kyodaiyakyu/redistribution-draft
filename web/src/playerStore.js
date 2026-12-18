import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

// 選手一覧は、基本情報（名前・成績・年俸など。シーズン中ほぼ変わらない）を一度だけ取得し、
// 「指名済みか（drafted_by）」は、すでに取得している指名表(picks)から画面側で付け足す。
// → 指名のたびに全選手（約1,300人）を取り直さなくて済む。
let cached = null; let cachedAt = 0; let inflight = null;
const TTL = 5 * 60 * 1000;
function loadBase() {
  if (cached && Date.now() - cachedAt < TTL) return Promise.resolve(cached);
  if (!inflight) inflight = api('/api/players?base=1').then((r) => { cached = r; cachedAt = Date.now(); return r; }).finally(() => { inflight = null; });
  return inflight;
}

export function usePlayers(picks) {
  const [base, setBase] = useState(cached || []);
  useEffect(() => { let off = false; loadBase().then((r) => { if (!off) setBase(r); }).catch(() => {}); return () => { off = true; }; }, []);
  return useMemo(() => {
    const m = new Map();
    (picks || []).forEach((p) => { if (p.season_player_id) m.set(p.season_player_id, p.season_team_id); });
    return base.map((p) => ({ ...p, drafted_by: m.get(p.id) ?? null }));
  }, [base, picks]);
}
