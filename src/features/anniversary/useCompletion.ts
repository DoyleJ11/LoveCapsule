import { useEffect, useRef, useState } from 'react';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import { Denied, sharedBook, visit } from './api';
import type { Sync } from './usePending';

// A video visit counts on entry. The server still decides when the chapter is
// eligible. Opening an early unlock must leave any outstanding activity intact.
export function useCompletion(
  sync: Sync,
  id: AdventureChapter | undefined,
  chapter: AdventureVisit | undefined,
  videoPage: boolean,
  lastSync?: Date
) {
  const { scope, run, refresh, deny, visible } = sync;
  const [failed, setFailed] = useState(false);
  const sending = useRef(false);
  const [receipt, setReceipt] = useState<string>();
  const entered = useRef<string | undefined>(undefined);
  const clip =
    chapter?.canOpen && chapter.video && chapter.openedAt ? chapter.reveal?.id : undefined;
  const complete = !!chapter?.completion || receipt === scope;
  const spa =
    id === 'head-spa' && (chapter?.activity === 'completed' || chapter?.activity === 'skipped');
  const allowed = !!id && !sharedBook(run) && !!chapter?.canDone && !complete;
  useEffect(() => {
    if (!visible) return;
    if (videoPage && clip) entered.current = clip;
    if (!allowed || sending.current || (!spa && (!clip || clip !== entered.current))) return;
    sending.current = true;
    void visit(run, id, { action: 'done' })
      .then(async (result) => {
        setReceipt(scope);
        setFailed(false);
        await refresh(result.version);
      })
      .catch((e) => {
        if (e instanceof Denied) deny();
        else setFailed(true);
      })
      .finally(() => {
        sending.current = false;
      });
  }, [visible, videoPage, clip, allowed, spa, scope, run, id, refresh, deny, lastSync]);
  return { complete, failed: failed && !complete };
}
