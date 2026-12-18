import { createContext, useContext, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { AdventureChapter, AdventureVisit, Discovery } from '../../types/adventure';
import { Denied, read, sign } from './api';
import { isStop, ordered } from './stops';

// Only keep compressed bytes in the foreground. Never persist a signed URL or
// prefetch through the device image cache. A fresh chapter must still name the
// exact photo before it can be displayed.
const maxBytes = 16 * 1024 * 1024;
export class PhotoMemory {
  private run?: Discovery;
  private photos = new Map<string, { blob: Blob; uri: string }>();
  private bytes = 0;
  private expiry?: ReturnType<typeof setTimeout>;
  private controller?: AbortController;
  private loadedVersion?: number;

  clear = () => {
    this.controller?.abort();
    this.controller = undefined;
    this.loadedVersion = undefined;
    clearTimeout(this.expiry);
    this.run = undefined;
    for (const { uri } of this.photos.values()) URL.revokeObjectURL(uri);
    this.photos.clear();
    this.bytes = 0;
  };

  get(run: Discovery, id: string) {
    return run === this.run ? this.photos.get(id) : undefined;
  }

  async warm(
    run: Discovery,
    stops: AdventureChapter[],
    version: number,
    controller: AbortController
  ) {
    const { signal } = controller;
    if (signal.aborted || (this.run === run && this.loadedVersion === version)) return;
    if (this.run !== run) {
      this.clear();
      this.run = run;
      this.expiry = setTimeout(this.clear, 240000);
    }
    this.controller?.abort();
    this.controller = controller;
    // Start the two multi-photo spreads first. Limit speculative traffic to
    // two requests in flight, and stop when the reader chooses a page.
    const queue = [...stops];
    const prepare = async () => {
      while (queue.length) {
        const key = queue.shift();
        if (!key) return;
        if (signal.aborted || this.bytes >= maxBytes) return;
        try {
          const chapter = (await read(run, key, signal)).chapters?.[key];
          if (!chapter) continue;
          const ids = (chapter.photos ?? []).filter((p) => p.status === 'current').map((p) => p.id);
          if (chapter.original) ids.unshift(chapter.original);
          for (const id of ids) {
            if (signal.aborted) return;
            if (this.photos.has(id)) continue;
            const url = await sign(run, id, signal);
            if (signal.aborted) return;
            const response = await fetch(url, {
              signal,
              cache: 'no-store',
              headers: { 'Cache-Control': 'no-store' },
            });
            if (!response.ok || signal.aborted) continue;
            const photo = await response.blob();
            if (signal.aborted) return;
            if (!photo.size || this.bytes + photo.size > maxBytes) continue;
            this.photos.set(id, { blob: photo, uri: URL.createObjectURL(photo) });
            this.bytes += photo.size;
          }
        } catch (e) {
          // A miss falls back to the normal, independently authorized photo path.
          if (e instanceof Denied) {
            if (!signal.aborted) this.clear();
            return;
          }
        }
      }
    };
    await Promise.all([prepare(), prepare()]);
    if (!signal.aborted) this.loadedVersion = version;
  }
}

export const PhotoMemoryContext = createContext<PhotoMemory | null>(null);

function multiPhoto(id: AdventureChapter) {
  return id === 'robson' || id === 'granville';
}

export function usePhotoMemory(access: object | null) {
  const focused = useIsFocused();
  const memory = useMemo(() => (access ? new PhotoMemory() : null), [access]);
  useEffect(() => {
    if (!memory || !focused) return;
    const change = AppState.addEventListener('change', (s) => {
      if (s !== 'active') memory.clear();
    });
    const warning = AppState.addEventListener('memoryWarning', memory.clear);
    return () => {
      change.remove();
      warning.remove();
      memory.clear();
    };
  }, [memory, focused]);
  return memory;
}

export function useScrapbookPhotos(
  run: Discovery,
  chapters: Partial<Record<AdventureChapter, AdventureVisit>> | undefined,
  version: number | undefined,
  locked: boolean
) {
  const memory = useContext(PhotoMemoryContext);
  const stops = ordered(chapters ?? {})
    .filter(({ visit }) => visit.location || visit.video || visit.completion)
    .map(({ id }) => id)
    .sort((a, b) => Number(multiPhoto(b)) - Number(multiPhoto(a)))
    .join(',');
  useEffect(() => {
    if (locked) memory?.clear();
    if (!memory || !stops || locked || version === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void memory.warm(run, stops.split(',').filter(isStop), version, controller);
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memory, run, stops, version, locked]);
}
