import { useEffect, useState, useCallback, useRef } from 'react';
import { api } from '../api.js';
import { usePolling, draftInterval } from '../poll.js';

// 指名状況の取得。state(軽い)を定期的に見て、指名に動きがあったときだけ picks(重い)を取り直す。
// intervalMs: 数値なら固定間隔 / 省略時は進行状況に合わせて自動（止まっていれば60秒、進行中は15秒、自分の手番は5秒）
export function useDraft(intervalMs, myTeamId) {
  const [state, setState] = useState(null);
  const [picks, setPicks] = useState([]);
  const [error, setError] = useState('');
  const ver = useRef(null);
  const stateRef = useRef(null);
  const reload = useCallback(async () => {
    try {
      const s = await api('/api/state');
      stateRef.current = s; setState(s);
      if (s.pickVersion == null || s.pickVersion !== ver.current) {
        const p = await api('/api/picks');
        ver.current = s.pickVersion ?? null; setPicks(p);
      }
      setError('');
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  usePolling(reload, () => (typeof intervalMs === 'number' ? intervalMs : typeof intervalMs === 'function' ? intervalMs(stateRef.current) : draftInterval(stateRef.current, myTeamId)), [myTeamId]);
  return { state, picks, error, reload };
}
