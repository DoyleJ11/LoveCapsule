import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../../providers/AuthProvider';
import { useCouple } from '../../providers/CoupleProvider';
import type { Discovery } from '../../types/adventure';
import { Denied, discover } from './api';

export const release = Date.parse('2026-12-20T07:00:00Z');
type Access = { owner: string; runs: Discovery[]; refresh: () => void };
export const AdventureAccess = createContext<Access | null>(null);

export function useRun(id?: string) {
  const entry = useContext(AdventureAccess);
  const run = entry?.runs.find((r) => r.run === id);
  return entry && run
    ? { run, entry, key: [entry.owner, run.mode, run.run, run.organizer].join('.') }
    : null;
}

export function useAdventureAccess() {
  const { user } = useAuth();
  const { couple, serverNow, overview } = useCouple();
  const owner = user && couple ? user.id + '.' + couple.id : null;
  const [access, setAccess] = useState<Access | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const ticket = useRef(0);
  const reading = useRef(false);
  const invalidate = useCallback(() => {
    ticket.current++;
    reading.current = false;
  }, []);
  const refresh = useCallback(async () => {
    if (!owner) return;
    const request = ++ticket.current;
    reading.current = true;
    try {
      const runs = await discover();
      if (request !== ticket.current) return;
      setFailure(null);
      setAccess((prev) => {
        if (!runs.length) return null;
        // Preserve the target object while the same account remains authorized.
        if (
          prev?.owner === owner &&
          prev.runs.length === runs.length &&
          runs.every(
            (r, i) =>
              r.run === prev.runs[i].run &&
              r.mode === prev.runs[i].mode &&
              r.organizer === prev.runs[i].organizer
          )
        )
          return prev;
        return { owner, runs, refresh };
      });
    } catch (error) {
      if (request !== ticket.current) return;
      if (error instanceof Denied) setAccess(null);
      setFailure(owner);
    } finally {
      if (request === ticket.current) reading.current = false;
    }
  }, [owner]);
  useEffect(() => {
    setAccess(null);
    setFailure(null);
    if (!owner) return;
    void refresh();
    const resume = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && !reading.current) void refresh();
    }, 5000);
    return () => {
      invalidate();
      resume.remove();
      clearInterval(timer);
    };
  }, [owner, refresh, invalidate]);
  useEffect(() => {
    if (!owner || !overview) return;
    const delay = release - serverNow();
    if (delay <= 0 || delay > 2147483647) return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') void refresh();
    }, delay);
    return () => clearTimeout(timer);
  }, [owner, refresh, overview, serverNow]);
  return {
    entry: access?.owner === owner ? access : null,
    failed: !!owner && failure === owner,
    refresh,
  };
}
