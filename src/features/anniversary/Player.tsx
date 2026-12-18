import type { Discovery } from '../../types/adventure';
import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, Pressable, View, StyleSheet } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Denied, sign } from './api';
import { Button, Copy, Glyph, Heading, Notice, styles } from './cards';

export function Player({
  run,
  id,
  deny,
  start,
  onEnd,
  manual = false,
  preloadOnly = false,
}: {
  run: Discovery;
  id: string;
  deny: () => void;
  start: boolean;
  onEnd?: () => void;
  manual?: boolean;
  preloadOnly?: boolean;
}) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, retry] = useState(0);
  const position = useRef(0);
  const controlled = manual || !!onEnd;
  const [fullscreen, setFullscreen] = useState(false);
  const [control, setControl] = useState<'play' | 'replay' | 'native'>('play');
  const playing = useRef(false);
  const hidden = useRef(preloadOnly);
  const loadedAt = useRef(0);
  const completed = useRef(false);
  const end = useRef(onEnd);
  useLayoutEffect(() => {
    end.current = onEnd;
  }, [onEnd]);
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
      if (ready && (!controlled || playing.current) && e.currentTime > 0)
        position.current = e.currentTime;
    });
    const finished = controlled
      ? player.addListener('playToEnd', () => {
          if (signal.aborted || !ready || !playing.current || AppState.currentState !== 'active')
            return;
          playing.current = false;
          position.current = 0;
          setControl('replay');
          if (!completed.current) {
            completed.current = true;
            end.current?.();
          }
        })
      : undefined;
    const error = player.addListener('statusChange', (e) => {
      if (e.status === 'error' && !signal.aborted) {
        ready = false;
        setPhase('failed');
      }
    });
    // Keep one native player across the transition from preload to playback.
    async function load() {
      setPhase('loading');
      try {
        loadedAt.current = Date.now();
        const uri = await sign(run, id, signal);
        if (signal.aborted) return;
        await player.replaceAsync({ uri, useCaching: false, contentType: 'progressive' });
        if (signal.aborted) return;
        if (player.status === 'error') throw new Error('Stream unavailable');
        if (position.current > 0) player.currentTime = position.current;
        ready = true;
        setPhase('ready');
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
      finished?.remove();
      error.remove();
      state.remove();
    };
  }, [player, run, id, deny, attempt, controlled]);
  useLayoutEffect(() => {
    const wasHidden = hidden.current;
    hidden.current = preloadOnly;
    if (preloadOnly) {
      if (!wasHidden) {
        player.pause();
        position.current = 0;
        if (phase === 'ready') player.currentTime = 0;
      }
      return;
    }
    // A reader may spend longer than the five-minute grant on this page.
    if (wasHidden && (phase === 'failed' || Date.now() - loadedAt.current > 240000)) {
      setPhase('loading');
      retry((n) => n + 1);
      return;
    }
    if (phase !== 'ready' || AppState.currentState !== 'active') return;
    if (controlled ? playing.current : start || attempt > 0) player.play();
  }, [preloadOnly, start, controlled, player, phase, attempt]);
  if (preloadOnly) return null;
  // AVKit owns dismissal and replay while fullscreen. Do not hide its
  // controls on an end notification before the inline view returns.
  const overlay = controlled && !fullscreen && control !== 'native';
  function play() {
    if (playing.current || phase !== 'ready' || AppState.currentState !== 'active') return;
    playing.current = true;
    setControl('native');
    if (control === 'replay') player.replay();
    else player.play();
  }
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
              <>
                <VideoView
                  style={styles.screen}
                  player={player}
                  accessibilityElementsHidden={overlay}
                  importantForAccessibility={overlay ? 'no-hide-descendants' : 'auto'}
                  onFullscreenEnter={controlled ? () => setFullscreen(true) : undefined}
                  onFullscreenExit={
                    controlled
                      ? () => {
                          setFullscreen(false);
                          if (player.playing) {
                            playing.current = true;
                            setControl('native');
                          }
                        }
                      : undefined
                  }
                  nativeControls={!overlay}
                  contentFit="contain"
                />
                {overlay ? (
                  <Pressable
                    style={controls.play}
                    accessibilityRole="button"
                    accessibilityLabel={control === 'replay' ? 'Replay video' : 'Play video'}
                    onPress={play}
                  >
                    <View style={controls.disc}>
                      <Glyph
                        name={control === 'replay' ? 'repeat' : 'play'}
                        color="#10101C"
                        size={26}
                      />
                    </View>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const controls = StyleSheet.create({
  play: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(16,16,28,0.12)',
  },
  disc: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.94)',
  },
});
