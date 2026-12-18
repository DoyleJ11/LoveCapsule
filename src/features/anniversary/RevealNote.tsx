import { type PropsWithChildren, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { styles } from './cards';

// Only decorate a confirmed opening. Replays and scrapbook visits are immediate.
export function RevealNote({ animate, children }: PropsWithChildren<{ animate: boolean }>) {
  const skipped = useRef(false);
  const [offset] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!animate) return;
    let active = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      if (reduced) {
        active = false;
        offset.setValue(0);
      }
    });
    async function enter() {
      if ((await AccessibilityInfo.isReduceMotionEnabled()) !== false || !active || skipped.current)
        return;
      offset.setValue(12);
      Animated.timing(offset, {
        toValue: 0,
        duration: 650,
        useNativeDriver: true,
      }).start();
    }
    void enter().catch(() => {
      /* The note remains fully visible without motion. */
    });
    return () => {
      active = false;
      listener.remove();
      offset.stopAnimation();
    };
  }, [animate, offset]);
  return (
    <Animated.View
      onTouchStart={() => {
        skipped.current = true;
        offset.setValue(0);
      }}
      style={[styles.group, { transform: [{ translateY: offset }] }]}
    >
      {children}
    </Animated.View>
  );
}
