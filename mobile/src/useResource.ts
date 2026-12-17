import {useCallback, useRef, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {useSession} from './session';
import {errorText} from './ui';
// Only the visible, unlocked screen reads private resources. Superseded responses cannot repaint it.
export function useResource<T>(path: string, pollMs = 0) {
  const {request, locked, inactive} = useSession();
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const focused = useRef(false), epoch = useRef(0), controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (!focused.current || locked || inactive) return;
    const generation = ++epoch.current; controller.current?.abort();
    const next = new AbortController(); controller.current = next; setLoading(true);
    try { const value = await request<T>(path, {signal: next.signal}); if (focused.current && generation === epoch.current) {setData(value); setError('');} return value; }
    catch (e) {if (focused.current && generation === epoch.current) setError(errorText(e));}
    finally {if (focused.current && generation === epoch.current) setLoading(false);}
  }, [path, request, locked, inactive]);
  useFocusEffect(useCallback(() => {
    focused.current = true; void refresh(); const timer = pollMs ? setInterval(refresh, pollMs) : null;
    return () => {focused.current = false; epoch.current++; controller.current?.abort(); if (timer) clearInterval(timer);};
  }, [refresh, pollMs]));
  return {data, error, loading, refresh};
}
