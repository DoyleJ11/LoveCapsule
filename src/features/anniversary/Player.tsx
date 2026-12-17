import type { Discovery } from '../../types/adventure';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Button } from '../../components/Button';
import { Denied, sign } from './api';
import { Card, Copy, Heading, styles } from './cards';

export function Player({ run, id, deny }: { run: Discovery; id: string; deny: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'failed' | 'ended'>('idle');
  const player = useVideoPlayer(null, (p) => {
    p.audioMixingMode = 'doNotMix';
    p.allowsExternalPlayback = false;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    p.timeUpdateEventInterval = 1;
  });
  const access = useRef<AbortController | null>(null);
  const position = useRef(0);
  const loading = useRef(false);
  useLayoutEffect(() => {
    const controller = new AbortController();
    access.current = controller;
    const state = AppState.addEventListener('change', (s) => {
      if (s !== 'active') {
        controller.abort();
        player.pause();
      }
    });
    const time = player.addListener('timeUpdate', (e) => {
      if (!loading.current && e.currentTime > 0) position.current = e.currentTime;
    });
    const error = player.addListener('statusChange', (e) => {
      if (e.status === 'error' && !controller.signal.aborted) setPhase('failed');
    });
    const end = player.addListener('playToEnd', () => setPhase('ended'));
    return () => {
      controller.abort();
      player.pause();
      state.remove();
      time.remove();
      error.remove();
      end.remove();
    };
  }, [player]);
  // Every explicit play/retry obtains a fresh, authorized link. Never persist it.
  async function play() {
    const signal = access.current?.signal;
    if (loading.current || !signal || signal.aborted) return;
    if (phase !== 'failed') position.current = 0;
    loading.current = true;
    player.pause();
    setPhase('loading');
    try {
      const uri = await sign(run, id, signal);
      if (signal.aborted) return;
      await player.replaceAsync({ uri, useCaching: false, contentType: 'progressive' });
      if (signal.aborted) return;
      if (player.status === 'error') throw new Error('Stream unavailable');
      if (position.current > 0) player.currentTime = position.current;
      setPhase('ready');
      if (AppState.currentState === 'active') player.play();
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof Denied) deny();
      else setPhase('failed');
    } finally {
      loading.current = false;
    }
  }
  return (
    <Card>
      <Heading>Your video</Heading>
      {phase !== 'idle' && phase !== 'failed' ? (
        <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />
      ) : null}
      {phase === 'failed' ? (
        <Copy>Couldn’t play the video. Retry to renew access. Your progress is still here.</Copy>
      ) : null}
      <Button
        title={
          phase === 'failed'
            ? 'Retry playback'
            : phase === 'idle' || phase === 'loading'
              ? 'Play video'
              : 'Replay video'
        }
        loading={phase === 'loading'}
        icon="play"
        variant="primary"
        onPress={play}
      />
      <Copy muted>
        Use the player to pause or skip ahead. Check your volume and headphones for sound.
      </Copy>
    </Card>
  );
}
