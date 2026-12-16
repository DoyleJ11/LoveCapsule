import type { Discovery } from '../../types/adventure';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Button } from '../../components/Button';
import { sign } from './api';
import { Card, Copy, Heading, styles } from './cards';

export function Player({ run, id }: { run: Discovery; id: string }) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'failed' | 'ended'>('idle');
  const player = useVideoPlayer(null, (p) => {
    p.audioMixingMode = 'doNotMix';
    p.allowsExternalPlayback = false;
  });
  const active = useRef(false);
  const loading = useRef(false);
  useEffect(() => {
    active.current = true;
    const state = AppState.addEventListener('change', (s) => {
      if (s !== 'active') player.pause();
    });
    const error = player.addListener('statusChange', (e) => {
      if (e.status === 'error') setPhase('failed');
    });
    const end = player.addListener('playToEnd', () => setPhase('ended'));
    return () => {
      active.current = false;
      state.remove();
      error.remove();
      end.remove();
    };
  }, [player]);
  // Every explicit play/retry obtains a fresh, authorized link. Never persist it.
  async function play() {
    if (loading.current) return;
    loading.current = true;
    setPhase('loading');
    try {
      const uri = await sign(run, id);
      if (!active.current) return;
      await player.replaceAsync({ uri, useCaching: false, contentType: 'progressive' });
      if (!active.current) return;
      if (player.status === 'error') throw new Error('Stream unavailable');
      setPhase('ready');
      if (AppState.currentState === 'active') player.play();
    } catch {
      if (active.current) setPhase('failed');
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
