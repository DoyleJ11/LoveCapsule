import { createContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../../providers/AuthProvider';
import { useCouple } from '../../providers/CoupleProvider';
import { discover } from './api';

type Entry = { owner: string; runs: string[] };
export const PreviewAccess = createContext<Entry | null>(null);

export function usePreviewAccess() {
  const { user } = useAuth();
  const { couple } = useCouple();
  const owner = user && couple ? user.id + '.' + couple.id : null;
  const [entry, setEntry] = useState<Entry | null>(null);
  useEffect(() => {
    setEntry(null);
    if (!owner) return;
    let request = 0;
    const update = async () => {
      const ticket = ++request;
      try {
        const runs = await discover();
        if (request === ticket) setEntry(runs.length ? { owner, runs } : null);
      } catch {
        // Cold access fails closed. An open preview has its own status/retry UI.
      }
    };
    void update();
    const resume = AppState.addEventListener('change', (s) => {
      if (s === 'active') void update();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void update();
    }, 60000);
    return () => {
      request++;
      clearInterval(timer);
      resume.remove();
    };
  }, [owner]);
  return entry?.owner === owner ? entry : null;
}
