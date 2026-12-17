import type { Discovery } from '../../types/adventure';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { View } from 'react-native';
import { Denied, sign } from './api';
import { Button, Copy, Heading, Notice, styles } from './cards';

export function Player({
  run,
  id,
  deny,
  onPlayback,
  onEnded,
  label = 'Play video',
}: {
  onPlayback?: () => void;
  onEnded?: () => void;
  label?: string;
  run: Discovery;
  id: string;
  deny: () => void;
}) {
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
  const started = useRef(false);
  const ended = useRef(onEnded);
  useLayoutEffect(() => {
    ended.current = onEnded;
  }, [onEnded]);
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
      if (e.status === 'error' && !controller.signal.aborted) {
        started.current = false;
        setPhase('failed');
      }
    });
    const end = player.addListener('playToEnd', () => {
      if (!started.current || controller.signal.aborted) return;
      started.current = false;
      setPhase('ended');
      ended.current?.();
    });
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
    started.current = false;
    player.pause();
    onPlayback?.();
    setPhase('loading');
    try {
      const uri = await sign(run, id, signal);
      if (signal.aborted) return;
      await player.replaceAsync({
        uri,
        useCaching: false,
        contentType: 'progressive',
      });
      if (signal.aborted) return;
      if (player.status === 'error') throw new Error('Stream unavailable');
      if (position.current > 0) player.currentTime = position.current;
      setPhase('ready');
      if (AppState.currentState === 'active') {
        player.play();
        started.current = true;
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof Denied) deny();
      else setPhase('failed');
    } finally {
      loading.current = false;
    }
  }
  return (
    <View style={phase === 'idle' ? styles.group : styles.spread}>
      {phase !== 'idle' ? (
        <View style={styles.middle}>
          {phase === 'failed' ? (
            <>
              <Heading center>Playback interrupted</Heading>
              <Notice warning>
                Couldn’t play the video. Retry to renew access. Your progress is still here.
              </Notice>
            </>
          ) : phase === 'loading' ? (
            <View style={[styles.video, styles.centered, styles.loading]}>
              <Copy style={styles.inverse}>Loading video…</Copy>
            </View>
          ) : (
            <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />
          )}
        </View>
      ) : null}
      <Button
        title={
          phase === 'failed'
            ? 'Retry playback'
            : phase === 'idle' || phase === 'loading'
              ? phase === 'loading'
                ? 'Starting playback…'
                : label
              : 'Replay video'
        }
        loading={phase === 'loading'}
        icon="play"
        variant="primary"
        onPress={play}
      />
    </View>
  );
}
