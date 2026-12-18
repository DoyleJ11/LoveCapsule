import type { Discovery } from '../../types/adventure';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, View, StyleSheet } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Denied, sign } from './api';
import { Button, Copy, Heading, Notice, styles } from './cards';

export function Player({
  run,
  id,
  deny,
  start,
}: {
  run: Discovery;
  id: string;
  deny: () => void;
  start: boolean;
}) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, retry] = useState(0);
  const position = useRef(0);
  const player = useVideoPlayer(null, (p) => {
    p.audioMixingMode = 'doNotMix';
    p.allowsExternalPlayback = false;
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    p.timeUpdateEventInterval = 1;
  });
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let ready = false;
    const stop = () => {
      controller.abort();
      player.pause();
    };
    const state = AppState.addEventListener('change', (s) => {
      if (s !== 'active') stop();
    });
    const time = player.addListener('timeUpdate', (e) => {
      if (ready && e.currentTime > 0) position.current = e.currentTime;
    });
    const error = player.addListener('statusChange', (e) => {
      if (e.status === 'error' && !signal.aborted) {
        ready = false;
        setPhase('failed');
      }
    });
    // Preload the authorized source for native controls. Only an explicit
    // Open video, Play, Replay or Retry request may start audio.
    async function load() {
      setPhase('loading');
      try {
        const uri = await sign(run, id, signal);
        if (signal.aborted) return;
        await player.replaceAsync({ uri, useCaching: false, contentType: 'progressive' });
        if (signal.aborted) return;
        if (player.status === 'error') throw new Error('Stream unavailable');
        if (position.current > 0) player.currentTime = position.current;
        ready = true;
        setPhase('ready');
        if ((start || attempt > 0) && AppState.currentState === 'active') player.play();
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof Denied) deny();
        else setPhase('failed');
      }
    }
    void load();
    return () => {
      stop();
      time.remove();
      error.remove();
      state.remove();
    };
  }, [player, run, id, deny, start, attempt]);
  return (
    <View style={[styles.middle, styles.playerSpace]}>
      {phase === 'failed' ? (
        <>
          <Heading center>Playback interrupted</Heading>
          <Notice warning>
            Couldn’t play the video. Retry to renew access. Your progress is still here.
          </Notice>
          <Button
            variant="primary"
            icon="play"
            title="Retry playback"
            onPress={() => retry((n) => n + 1)}
          />
        </>
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.centered]}>
          <View style={styles.video}>
            {phase === 'loading' ? (
              <Copy center style={styles.inverse}>
                Loading video…
              </Copy>
            ) : (
              <VideoView
                style={styles.screen}
                player={player}
                nativeControls
                contentFit="contain"
              />
            )}
          </View>
        </View>
      )}
    </View>
  );
}
