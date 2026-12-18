import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Dimensions,
  Easing,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutRectangle,
} from 'react-native';
import type { AdventureVisit } from '../../types/adventure';
import { Button, Copy, Display, Label, Notice, styles } from './cards';
import { Letter } from './Scrapbook';
import { curve, Envelope } from './Envelope';

type Props = {
  name: string;
  reveal: AdventureVisit['reveal'];
  busy: boolean;
  failed: boolean;
  open: () => void;
  refresh: () => void;
  photo: () => void;
  play: () => void;
};

export function DinnerLetter({ name, reveal, busy, failed, open, refresh, photo, play }: Props) {
  const { fontScale } = useWindowDimensions();
  const [clock] = useState(() => new Animated.Value(0));
  const layout = useRef<{ origin?: LayoutRectangle; height?: number }>({});
  const latch = useRef(false);
  const motion = useRef(false);
  const [slow, setSlow] = useState(false);
  const [request, setRequest] = useState(false);
  const [start, setStart] = useState<{ origin: LayoutRectangle; height: number }>();
  const [card, setCard] = useState<LayoutRectangle>();
  const [readable, setReadable] = useState(false);
  const [settled, setSettled] = useState(false);
  const moving = !!(start && reveal?.letter && !settled);
  const blocked = moving && !readable;
  const refreshOnly = request && !busy && !failed && !reveal;
  const bounds = moving && start && card ? { ...start, card } : undefined;

  useEffect(() => {
    let current = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      current = false;
      motion.current = !reduced;
      if (reduced) setStart(undefined);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (current) motion.current = reduced === false;
      })
      .catch(() => {
        /* With an unknown preference, keep the letter still. */
      });
    const resize = Dimensions.addEventListener('change', () => setStart(undefined));
    return () => {
      current = false;
      listener.remove();
      resize.remove();
    };
  }, []);
  useEffect(() => {
    if (!busy || reveal) return;
    const pending = setTimeout(() => setSlow(true), 260);
    return () => clearTimeout(pending);
  }, [busy, reveal]);
  useLayoutEffect(() => {
    if (failed) latch.current = false;
  }, [failed]);
  useLayoutEffect(() => {
    if (!moving) return;
    if (!card) {
      // A missing layout must never strand an authorized letter behind the envelope.
      const fallback = setTimeout(() => setStart(undefined), 450);
      return () => clearTimeout(fallback);
    }
    const animation = Animated.timing(clock, {
      toValue: 2650,
      duration: 2650,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    animation.start();
    // Only presentation depends on the clock. Skip and both navigation exits
    // work even if the native animation never calls back.
    const controls = setTimeout(() => setReadable(true), 2390);
    const settle = setTimeout(() => setSettled(true), 2690);
    return () => {
      animation.stop();
      // Fabric can retain the last native opacity on interruption. Finish
      // the same graph so Skip lands on fully visible text and controls.
      clock.setValue(2650);
      clearTimeout(controls);
      clearTimeout(settle);
    };
  }, [moving, card, clock]);

  function trigger() {
    if (latch.current || busy || reveal || AppState.currentState !== 'active') return;
    latch.current = true;
    const { origin, height } = layout.current;
    setSettled(false);
    setRequest(true);
    setSlow(false);
    setStart(motion.current && origin && height ? { origin, height } : undefined);
    open();
  }
  const fadeOut = { opacity: curve(clock, [0, 65, 250], [1, 0.82, 0]) };
  const titleFade = { opacity: curve(clock, [0, 55, 176], [1, 0.79, 0]) };
  const show = (times: number[]) =>
    moving ? { opacity: curve(clock, times, [0, 0.12, 0.8, 1]) } : { opacity: 1 };
  return (
    // Force a fresh text measurement when Dynamic Type changes mid-read.
    <View key={fontScale} style={s.outer}>
      <Label>{name}</Label>
      <View style={s.stage}>
        {reveal ? (
          <View
            style={s.reading}
            pointerEvents={blocked ? 'none' : 'auto'}
            accessibilityElementsHidden={blocked}
            importantForAccessibility={blocked ? 'no-hide-descendants' : 'auto'}
          >
            <Animated.View style={show([1720, 1790, 1960, 2120])}>
              <Display size={38}>
                {reveal.sender ? 'From ' + reveal.sender : 'A message for you'}
              </Display>
            </Animated.View>
            {reveal.letter ? (
              <Animated.View
                testID="dinner-paper"
                onLayout={
                  moving && !card
                    ? (e) => {
                        const frame = e.nativeEvent.layout;
                        if (frame.width > 0 && frame.height > 0 && start && start.height > frame.y)
                          setCard(frame);
                        else setStart(undefined);
                      }
                    : undefined
                }
                style={[s.outer, show([2070, 2130, 2310, 2420])]}
              >
                <Letter text={reveal.letter} compact={false} />
              </Animated.View>
            ) : null}
            <Animated.View style={show([2270, 2330, 2520, 2650])}>
              <Button title="Play video" icon="play" variant="primary" onPress={play} />
            </Animated.View>
          </View>
        ) : null}
        {!reveal || moving ? (
          <View
            testID="dinner-invitation"
            onLayout={(e) => {
              if (!moving) layout.current.height = e.nativeEvent.layout.height;
            }}
            style={[s.invite, moving && [s.layer, { height: start?.height }]]}
            pointerEvents={moving ? 'none' : 'auto'}
            accessibilityElementsHidden={moving}
            importantForAccessibility={moving ? 'no-hide-descendants' : 'auto'}
          >
            <View style={[styles.middle, s.intro]}>
              <Pressable
                testID="dinner-envelope"
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                onLayout={(e) => {
                  const origin = e.nativeEvent.layout;
                  layout.current.origin = origin;
                  if (moving && !card && start && origin.y !== start.origin.y)
                    setStart({ ...start, origin });
                }}
                style={s.envelope}
                disabled={busy || moving}
                onPress={refreshOnly ? refresh : trigger}
              >
                <Envelope clock={clock} bounds={bounds} />
              </Pressable>
              <Animated.View style={[s.copy, titleFade]}>
                <Display center size={42}>
                  One last thing…
                </Display>
                <Copy center>
                  Before the evening ends, there’s one more moment I want us to share.
                </Copy>
                {failed || refreshOnly ? (
                  <Notice warning>
                    {failed
                      ? 'Couldn’t confirm the opening. Please try again.'
                      : 'Waiting for confirmation. Refresh to check your capsule.'}
                  </Notice>
                ) : null}
              </Animated.View>
            </View>
            <Animated.View style={[s.actions, fadeOut]}>
              <Button
                title={
                  refreshOnly
                    ? 'Refresh final capsule'
                    : failed
                      ? 'Retry opening capsule'
                      : 'Open my final capsule'
                }
                variant="primary"
                icon={refreshOnly ? 'refresh' : 'gift'}
                disabled={busy || moving}
                loading={busy && !moving && slow}
                onPress={refreshOnly ? refresh : trigger}
              />
              <Button quiet title="Dinner together" icon="camera" onPress={photo} />
            </Animated.View>
          </View>
        ) : null}
        {blocked ? (
          <Animated.View
            style={[
              s.skip,
              {
                top: (start?.height ?? 0) - 52,
                opacity: curve(clock, [260, 410, 2010, 2210], [0, 1, 1, 0]),
              },
            ]}
          >
            <Button title="Skip animation" quiet onPress={() => setSettled(true)} />
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  outer: { flexGrow: 1 },
  stage: { flexGrow: 1, marginTop: 8 },
  reading: { flexGrow: 1, gap: 20, zIndex: 1 },
  invite: { flexGrow: 1, gap: 20 },
  layer: { position: 'absolute', left: 0, right: 0, top: 0 },
  intro: { paddingTop: 12, gap: 36 },
  copy: { gap: 16 },
  actions: { gap: 20 },
  envelope: { width: '56%', alignSelf: 'center', aspectRatio: 200 / 124, zIndex: 1 },
  skip: { zIndex: 2, position: 'absolute', left: 0, right: 0 },
});
