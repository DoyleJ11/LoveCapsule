import { useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Easing,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import type { AdventureVisit, Discovery } from '../../types/adventure';
import { Button, Copy, Display, Label, Notice, styles } from './cards';
import { GiftArt } from './GiftArt';
import { GiftShake } from './GiftShake';
import { Player } from './Player';

type Props = {
  name: string;
  run: Discovery;
  reveal: AdventureVisit['reveal'];
  canShake: boolean;
  busy: boolean;
  failed: boolean;
  onOpen: () => void;
  onRefresh: () => void;
  onLater: () => void;
  onContinue: () => void;
  deny: () => void;
};

function useMotionAllowed(setSkip: (skip: boolean) => void) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let current = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      current = false;
      if (reduced) setSkip(true);
      setAllowed(!reduced);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (current) setAllowed(value === false);
      })
      .catch(() => {
        /* Unknown accessibility settings use the still path. */
      });
    return () => {
      current = false;
      listener.remove();
    };
  }, [setSkip]);
  return allowed;
}

// Each fade mounts only at its beat. Concealed text never enters the native
// view tree, and there is no tappable, transparent player behind the box.
function Fade({
  children,
  duration,
  animate,
  rise = false,
  fill = false,
  hidden = false,
}: PropsWithChildren<{
  duration: number;
  animate: boolean;
  rise?: boolean;
  fill?: boolean;
  hidden?: boolean;
}>) {
  const [opacity] = useState(() => new Animated.Value(animate ? 0 : 1));
  useLayoutEffect(() => {
    if (hidden) return;
    if (!animate) {
      opacity.setValue(1);
      return;
    }
    const fade = Animated.timing(opacity, {
      toValue: 1,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, duration, animate, hidden]);
  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'auto'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[
        hidden && !fill && StyleSheet.absoluteFill,
        fill && styles.middle,
        { opacity },
        rise && {
          transform: [
            { translateY: opacity.interpolate({ inputRange: [0, 1], outputRange: [9, 0] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

type Beat = 'gift' | 'sender' | 'frame' | 'settled';
export function FriendGift({
  name,
  run,
  reveal,
  canShake,
  busy,
  failed,
  onOpen,
  onRefresh,
  onLater,
  onContinue,
  deny,
}: Props) {
  const { height, fontScale } = useWindowDimensions();
  const compact = height < 740 && fontScale > 1.15;
  const [shake, setShake] = useState(false);
  const [beat, setBeat] = useState<Beat>('gift');
  const [skip, setSkip] = useState(false);
  const motion = useMotionAllowed(setSkip);
  const [requested, setRequested] = useState(false);
  const [slow, setSlow] = useState(false);
  const [usedShakeHint, rememberHint] = useState(false);
  const [ended, setEnded] = useState(false);
  const latch = useRef(false);
  const pressedAt = useRef(0);
  const [rock] = useState(() => new Animated.Value(0));
  const [open] = useState(() => new Animated.Value(0));
  const clip = reveal?.id;
  const waiting = requested && !failed && !clip;
  const moving = motion && requested && !skip && !failed;
  const unfolding = !!clip && moving;
  const stage = !clip ? 'gift' : unfolding ? beat : 'settled';
  const animating = !!clip && stage !== 'settled';

  useEffect(() => {
    if (!waiting || !motion) return;
    const timer = setTimeout(() => setSlow(true), 280);
    return () => clearTimeout(timer);
  }, [waiting, motion]);
  useLayoutEffect(() => {
    if (failed || !motion) {
      rock.stopAnimation();
      rock.setValue(0);
    }
    if (failed) latch.current = false;
  }, [failed, motion, rock]);
  useEffect(
    () => () => {
      rock.stopAnimation();
    },
    [rock]
  );
  useLayoutEffect(() => {
    if (!unfolding) return;
    // The acknowledgment runs while the server authorizes the open. A slow
    // response holds a closed box. Only a confirmed reveal starts the lift.
    const delay = Math.max(0, 200 - (Date.now() - pressedAt.current));
    const lift = Animated.timing(open, {
      toValue: 740,
      duration: 740,
      delay,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    lift.start();
    const sender = setTimeout(() => setBeat('sender'), delay + 740);
    const frame = setTimeout(() => setBeat('frame'), delay + 1620);
    const settled = setTimeout(() => setBeat('settled'), delay + 2140);
    return () => {
      lift.stop();
      clearTimeout(sender);
      clearTimeout(frame);
      clearTimeout(settled);
    };
  }, [unfolding, open, clip]);

  function trigger() {
    if (latch.current || busy || clip || AppState.currentState !== 'active') return;
    latch.current = true;
    pressedAt.current = Date.now();
    rememberHint(shake);
    setSlow(!motion);
    setRequested(true);
    setSkip(!motion);
    if (motion) {
      rock.setValue(0);
      Animated.timing(rock, {
        toValue: 210,
        duration: 210,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start();
    }
    onOpen();
  }
  const retryRead = waiting && !busy;
  const disabled = busy || !!clip;
  const listen = canShake && motion && !requested && !failed && !busy && !clip;
  const footer = animating ? (
    <Button quiet title="Skip animation" onPress={() => setSkip(true)} />
  ) : (
    <Button quiet title="Come back later" onPress={onLater} />
  );
  const sealed = stage === 'gift' || !reveal;
  const gift = sealed ? (
    <>
      <Label>{name}</Label>
      <View style={[styles.middle, compact && giftStyle.tight]}>
        {listen ? <GiftShake onShake={trigger} onAvailable={setShake} /> : null}
        <Pressable
          style={compact && giftStyle.short}
          accessibilityRole="button"
          accessibilityLabel={
            retryRead ? 'Refresh message' : failed ? 'Retry opening gift' : 'Open gift'
          }
          accessibilityState={{ disabled, busy: waiting && busy }}
          accessibilityElementsHidden={!!clip}
          disabled={disabled}
          onPress={retryRead ? onRefresh : trigger}
        >
          <GiftArt rock={rock} open={open} />
        </Pressable>
        <Animated.View
          style={[
            styles.group,
            {
              opacity:
                moving && !slow && !retryRead
                  ? rock.interpolate({
                      inputRange: [0, 60, 210],
                      outputRange: [1, 0.88, 0],
                      extrapolate: 'clamp',
                    })
                  : open.interpolate({
                      inputRange: [0, 130],
                      outputRange: [1, 0],
                      extrapolate: 'clamp',
                    }),
            },
          ]}
          accessibilityElementsHidden={!!clip}
          importantForAccessibility={clip ? 'no-hide-descendants' : 'auto'}
        >
          <View style={slow && moving && !retryRead && giftStyle.hidden}>
            <Display center size={compact ? 28 : 32}>
              A message for you
            </Display>
          </View>
          <View style={giftStyle.instructions}>
            {failed || retryRead ? (
              <Notice warning>
                {retryRead
                  ? 'Waiting for confirmation. Tap the gift to refresh.'
                  : 'Couldn’t open your message. Tap the gift to retry.'}
              </Notice>
            ) : slow ? (
              <Fade duration={160} animate={moving}>
                <Copy center>Opening your message…</Copy>
              </Fade>
            ) : (
              <Copy center>
                {(requested ? usedShakeHint : listen && shake)
                  ? 'Give your phone a gentle shake\nor tap the gift to open it.'
                  : 'Tap the gift to open it'}
              </Copy>
            )}
          </View>
        </Animated.View>
      </View>
      {footer}
    </>
  ) : null;
  return (
    <>
      {gift}
      {!sealed ? (
        <View style={styles.group}>
          <Label>{name}</Label>
          <Fade duration={790} animate={animating} rise>
            <Display size={38}>
              {reveal.sender ? 'From ' + reveal.sender : 'A message for you'}
            </Display>
          </Fade>
        </View>
      ) : null}
      {/* The server supplies this id only after Open. Buffer through the lid lift. */}
      {reveal ? (
        <Fade
          duration={520}
          animate={animating}
          fill={!sealed}
          hidden={sealed || stage === 'sender'}
        >
          <Player
            key={reveal.id}
            run={run}
            id={reveal.id}
            deny={deny}
            preloadOnly={sealed}
            start={false}
            onEnd={() => setEnded(true)}
          />
        </Fade>
      ) : null}
      {sealed ? null : animating ? (
        footer
      ) : ended || !requested ? (
        <Fade duration={350} animate={requested && ended && motion}>
          <Button title="Continue chapter" variant="primary" onPress={onContinue} />
        </Fade>
      ) : (
        <Button quiet title="Continue without video" onPress={onContinue} />
      )}
    </>
  );
}

const giftStyle = StyleSheet.create({
  tight: { gap: 4 },
  short: { marginTop: -18 },
  hidden: { opacity: 0 },
  instructions: { minHeight: 48 },
});
