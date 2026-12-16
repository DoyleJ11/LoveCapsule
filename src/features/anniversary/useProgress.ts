import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Denied, read, type Status } from './api';

export function useProgress(run: string) {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [status, setStatus] = useState<Status>();
  const [offline, setOffline] = useState(false);
  const [locked, setLocked] = useState(false);
  const [lastSync, setLastSync] = useState<Date>();
  const ticket = useRef(0);
  const polling = useRef(false);
  const invalidate = useCallback(() => {
    ticket.current++;
  }, []);
  const minimum = useRef(-1);
  const mounted = useRef(false);
  const deny = useCallback(() => {
    ticket.current++;
    setStatus(undefined);
    setLastSync(undefined);
    setOffline(false);
    setLocked(true);
  }, []);
  const refresh = useCallback(
    async (version = 0) => {
      if (!mounted.current) return;
      minimum.current = Math.max(minimum.current, version);
      const request = ++ticket.current;
      try {
        const next = await read(run);
        if (request !== ticket.current || next.version < minimum.current) return;
        minimum.current = next.version;
        setStatus(next);
        setLocked(false);
        setOffline(false);
        setLastSync(new Date());
      } catch (error) {
        if (request !== ticket.current) return;
        if (error instanceof Denied) deny();
        else setOffline(true);
      }
    },
    [run, deny]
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
  return { status, offline, locked, lastSync, refresh, deny, focused, active };
}
