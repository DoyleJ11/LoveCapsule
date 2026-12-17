import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Denied } from './api';

type Snapshot = { version: number; now: string; nextBoundary: string | null };

// Each screen is keyed to the discovered owner, mode, run and selected chapter.
export function useProgress<T extends Snapshot>(load: (signal: AbortSignal) => Promise<T>) {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [status, setStatus] = useState<T>();
  const [offline, setOffline] = useState(false);
  const [locked, setLocked] = useState(false);
  const [lastSync, setLastSync] = useState<Date>();
  const request = useRef<AbortController | null>(null);
  const polling = useRef(false);
  const invalidate = useCallback(() => {
    request.current?.abort();
  }, []);
  const minimum = useRef(-1);
  const mounted = useRef(false);
  const deny = useCallback(() => {
    invalidate();
    setStatus(undefined);
    setLastSync(undefined);
    setOffline(false);
    setLocked(true);
  }, [invalidate]);
  const refresh = useCallback(
    async (version = 0) => {
      if (!mounted.current) return;
      minimum.current = Math.max(minimum.current, version);
      invalidate();
      const controller = new AbortController();
      request.current = controller;
      try {
        const next = await load(controller.signal);
        if (controller.signal.aborted || next.version < minimum.current) return;
        minimum.current = next.version;
        setStatus(next);
        setLocked(false);
        setOffline(false);
        setLastSync(new Date());
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof Denied) deny();
        else setOffline(true);
      }
    },
    [load, deny, invalidate]
  );
  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => {
      mounted.current = false;
      invalidate();
      listener.remove();
    };
  }, [invalidate]);
  useEffect(() => {
    if (!focused || !active) return;
    const poll = async () => {
      if (polling.current) return;
      polling.current = true;
      try {
        await refresh();
      } finally {
        polling.current = false;
      }
    };
    const initial = setTimeout(poll, 0);
    const timer = setInterval(poll, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      polling.current = false;
      invalidate();
    };
  }, [active, focused, refresh, invalidate]);
  useEffect(() => {
    if (!active || !focused || !status?.nextBoundary) return;
    const delay = Date.parse(status.nextBoundary) - Date.parse(status.now);
    // Long deadlines are re-evaluated with each foreground poll. Only the
    // server can actually grant anything when a timer fires.
    if (!(delay > 0 && delay <= 60000)) return;
    const timer = setTimeout(() => void refresh(), delay);
    return () => clearTimeout(timer);
  }, [active, focused, refresh, status]);
  return { status, offline, locked, lastSync, refresh, deny, focused, active };
}
