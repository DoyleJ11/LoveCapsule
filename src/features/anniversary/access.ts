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
  const request = useRef<AbortController | null>(null);
  const currentOwner = useRef<string | null>(null);
  const invalidate = useCallback(() => {
    request.current?.abort();
    request.current = null;
  }, []);
  const refresh = useCallback(async () => {
    if (!owner || currentOwner.current !== owner) return;
    invalidate();
    const controller = new AbortController();
    request.current = controller;
    try {
      const runs = await discover(controller.signal);
      if (controller.signal.aborted) return;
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
      if (controller.signal.aborted) return;
      if (error instanceof Denied) setAccess(null);
      setFailure(owner);
    } finally {
      if (controller === request.current) request.current = null;
    }
  }, [owner, invalidate]);
  useEffect(() => {
    setAccess(null);
    setFailure(null);
    if (!owner) return;
    currentOwner.current = owner;
    void refresh();
    const resume = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && !request.current) void refresh();
    }, 5000);
    return () => {
      currentOwner.current = null;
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
