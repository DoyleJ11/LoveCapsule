import { Component, type ReactNode, useLayoutEffect, useRef, useCallback } from 'react';
import { Platform } from 'react-native';
import { isDevice } from 'expo-device';
import {
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { sampleShake, type ShakeFilter } from './shake';

type Props = { onShake: () => void; onAvailable: (value: boolean) => void };

// Sensor registration is optional. Even a native registration error must
// leave the pressable, the retry state and both navigation exits intact.
class SensorBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
function Accelerometer({ onShake, onAvailable }: Props) {
  const { sensor } = useAnimatedSensor(SensorType.ACCELEROMETER, {
    interval: 32,
    adjustToInterfaceOrientation: false,
  });
  const filter = useSharedValue<ShakeFilter | null>(null);
  const current = useRef(onShake);
  useLayoutEffect(() => {
    current.current = onShake;
  }, [onShake]);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      onAvailable(false);
    };
  }, [onAvailable]);
  const signal = useCallback(
    (open: boolean) => {
      if (!live.current) return;
      if (open) current.current();
      else onAvailable(true);
    },
    [onAvailable]
  );
  useAnimatedReaction(
    () => sensor.value,
    (a, prior) => {
      // Ignore the initial shared value (also left over from earlier subscriptions).
      if (!prior || !Number.isFinite(a.x + a.y + a.z) || (!a.x && !a.y && !a.z)) return;
      const prev = filter.value;
      if (prev?.opened) return;
      const next = sampleShake(prev, a, performance.now());
      filter.value = next;
      if (!prev) scheduleOnRN(signal, false);
      if (next.opened) scheduleOnRN(signal, true);
    }
  );
  return null;
}
export function GiftShake(props: Props) {
  return Platform.OS === 'ios' && isDevice ? (
    <SensorBoundary>
      <Accelerometer {...props} />
    </SensorBoundary>
  ) : null;
}
