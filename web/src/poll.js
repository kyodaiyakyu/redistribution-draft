import { useEffect, useRef } from 'react';

// 無料枠のリクエスト数を節約するための定期実行。
// ・画面が見えていない間（タブが裏・スマホがスリープ）は止め、見えた瞬間に1回更新する
// ・間隔は intervalOf() で都合に合わせて変えられる（自分の手番が近いときだけ短くする、など）
export function usePolling(fn, intervalOf, deps = []) {
  const fnRef = useRef(fn); fnRef.current = fn;
  const ivRef = useRef(intervalOf); ivRef.current = intervalOf;
  useEffect(() => {
    let timer = null; let stopped = false;
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const schedule = () => {
      if (stopped) return;
      clearTimeout(timer);
      if (!visible()) return;
      const ms = typeof ivRef.current === 'function' ? ivRef.current() : ivRef.current;
      if (!ms) return;
      timer = setTimeout(async () => { try { await fnRef.current(); } catch { /* 次回に再試行 */ } schedule(); }, ms);
    };
    const onVis = () => { if (visible()) { Promise.resolve().then(() => fnRef.current()).catch(() => {}).finally(schedule); } else clearTimeout(timer); };
    document.addEventListener('visibilitychange', onVis);
    schedule();
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

// セッションの動き方に合わせた間隔(ms)。止まっているときは遅く、手番が近い自分のチームだけ速く。
export function draftInterval(state, myTeamId, fastMs = 5000) {
  if (!state || !state.sessions) return 10000;
  const run = state.sessions.find((s) => s.status === 'active' || s.status === 'bidding');
  if (!run) return 60000; // 開始前・一時停止・終了後
  if (myTeamId != null && run.status === 'active' && run.current_team_id === myTeamId) return fastMs;
  return Math.max(fastMs, 15000);
}
