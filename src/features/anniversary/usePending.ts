import type { Discovery } from '../../types/adventure';
import { useCallback, useEffect, useRef, useState } from 'react';
import { encryptedStorage } from '../../lib/secure-storage';
import { Conflict, Denied } from './api';
import { rememberScope } from './drafts';

export type Sync = {
  run: Discovery;
  scope: string;
  refresh: (version?: number) => Promise<void>;
  deny: () => void;
  visible?: boolean;
};

// Store the exact choice, photo edit or recovery request before sending.
export function usePending<T>(
  sync: Sync,
  kind: 'answer' | 'recovery' | 'edit',
  send: (value: T) => Promise<{ version: number }>
) {
  const key = sync.scope + '.' + kind;
  const [pending, setPending] = useState<T>();
  const [loading, setLoading] = useState(true);
  const [attempt, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<number>();
  const [error, setError] = useState('');
  const sending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    let current = true;
    mounted.current = true;
    setLoading(true);
    void encryptedStorage
      .getItem(key)
      .then((value) => {
        if (!current) return;
        setPending(value ? JSON.parse(value) : undefined);
        setLoading(false);
        setError('');
      })
      .catch(() => {
        if (current) setError('Couldn’t read this phone’s draft. Try again.');
      });
    return () => {
      current = false;
      mounted.current = false;
    };
  }, [attempt, key]);

  async function submit(value: T, onStored?: () => void) {
    if (!mounted.current || loading || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setReceipt(undefined);
    let persisted = !!pending;
    try {
      if (!persisted) {
        rememberScope(sync.scope);
        await encryptedStorage.setItem(key, JSON.stringify(value));
        persisted = true;
        setPending(value);
        onStored?.();
      }
      if (!mounted.current) return;
      const result = await send(value);
      setReceipt(result.version);
      await encryptedStorage.removeItem(key);
      setPending(undefined);
      await sync.refresh(result.version);
    } catch (e) {
      if (e instanceof Denied) sync.deny();
      else {
        setError(
          !persisted
            ? 'Couldn’t keep a draft. Please try again.'
            : e instanceof Conflict
              ? kind === 'recovery'
                ? 'This request conflicts with an earlier one. Refresh and review recent actions.'
                : kind === 'edit'
                  ? 'Photo changed in another session. Check the latest copy.'
                  : 'A different answer was saved in another session. Check it before discarding this draft.'
              : 'Saved on this phone. Server confirmation is still pending.'
        );
        void sync.refresh();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const discard = useCallback(async () => {
    if (sending.current) return;
    try {
      await encryptedStorage.removeItem(key);
      setPending(undefined);
      setError('');
    } catch {
      setError('Couldn’t clear the draft. Please retry.');
    }
  }, [key]);
  return {
    loading,
    pending,
    busy,
    submit,
    error,
    receipt,
    discard,
    retry: () => reload((v) => v + 1),
  };
}
