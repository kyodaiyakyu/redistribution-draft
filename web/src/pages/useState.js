import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
export function useDraft(intervalMs = 10000) {
  const [state, setState] = useState(null);
  const [picks, setPicks] = useState([]);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api('/api/state'), api('/api/picks')]);
      setState(s); setPicks(p); setError('');
    } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { reload(); const t = setInterval(reload, intervalMs); return () => clearInterval(t); }, [reload, intervalMs]);
  return { state, picks, error, reload };
}
