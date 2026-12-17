import { useEffect, useRef, useState } from 'react';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import { encryptedStorage } from '../../lib/secure-storage';
import { Denied, sharedBook, visit } from './api';
import { rememberScope } from './drafts';
import type { Sync } from './usePending';

// Opening and replay are independent of completion. Keep an end receipt only
// until this participant's run accepts Done, even if the clip was unlocked early.
export function useCompletion(
  sync: Sync,
  id: AdventureChapter | undefined,
  chapter: AdventureVisit | undefined,
  lastSync?: Date
) {
  const { scope, run, refresh, deny, visible } = sync;
  const key = scope + '.watched';
  const [watched, setWatched] = useState<string>();
  const [failed, setFailed] = useState(false);
  const sending = useRef(false);
  const confirmed = useRef<string | undefined>(undefined);
  const participant = !!id && !sharedBook(run);
  const clip = participant && chapter?.openedAt && chapter.canOpen ? chapter.reveal?.id : undefined;
  const complete = !!chapter?.completion;
  const receiptKey = clip ? key + ':' + clip : undefined;
  const hasWatched = !!receiptKey && watched === receiptKey;
  const ready =
    participant &&
    chapter?.canDone &&
    !complete &&
    (id === 'head-spa'
      ? chapter.activity === 'completed' || chapter.activity === 'skipped'
      : hasWatched);
  useEffect(() => {
    if (!clip || complete) return;
    let active = true;
    void encryptedStorage
      .getItem(key)
      .then((value) => {
        if (active && value === clip) setWatched(receiptKey);
      })
      .catch(() => {
        /* A replay can still complete this chapter. */
      });
    return () => {
      active = false;
    };
  }, [key, clip, complete, receiptKey]);
  useEffect(() => {
    if (!ready || !visible || sending.current || confirmed.current === key) return;
    sending.current = true;
    void visit(run, id, { action: 'done' })
      .then(async (receipt) => {
        confirmed.current = key;
        setFailed(false);
        if (clip) await encryptedStorage.removeItem(key).catch(() => {});
        await refresh(receipt.version);
      })
      .catch((e) => {
        if (e instanceof Denied) deny();
        else setFailed(true);
      })
      .finally(() => {
        sending.current = false;
      });
  }, [ready, visible, run, id, key, clip, refresh, deny, lastSync]);
  async function ended() {
    if (!clip || complete || hasWatched) return;
    try {
      rememberScope(scope);
      await encryptedStorage.setItem(key, clip);
    } catch {
      if (!chapter?.canDone) setFailed(true);
    }
    setWatched(receiptKey);
  }
  return {
    ended,
    watched: hasWatched,
    failed: failed && !complete,
  };
}
