import { type PropsWithChildren, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { Button } from '../../components/Button';
import { styles } from './cards';

// Only decorate a confirmed opening. Replays and scrapbook visits are immediate.
export function RevealNote({ animate, children }: PropsWithChildren<{ animate: boolean }>) {
  const [offset] = useState(() => new Animated.Value(0));
  const [moving, setMoving] = useState(false);
  function skip() {
    offset.setValue(0);
    setMoving(false);
  }
  useEffect(() => {
    if (!animate) return;
    let active = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      if (reduced) {
        active = false;
        offset.setValue(0);
        setMoving(false);
      }
    });
    async function enter() {
      if ((await AccessibilityInfo.isReduceMotionEnabled()) !== false || !active) return;
      offset.setValue(12);
      setMoving(true);
      Animated.timing(offset, { toValue: 0, duration: 650, useNativeDriver: true }).start(() => {
        if (active) setMoving(false);
      });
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
    <>
      <Animated.View style={[styles.group, { transform: [{ translateY: offset }] }]}>
        {children}
      </Animated.View>
      {moving ? <Button compact title="Skip animation" onPress={skip} /> : null}
    </>
  );
}
