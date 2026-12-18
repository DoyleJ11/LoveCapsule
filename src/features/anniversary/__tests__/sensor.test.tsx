import { act, render } from '@testing-library/react-native';
import { GiftShake } from '../GiftShake';

type Reading = { x: number; y: number; z: number };
let mockReaction: (a: Reading, prior: Reading | null) => void;
let mockDenied = false;
let mockDevice = true;
jest.mock('expo-device', () => ({
  get isDevice() {
    return mockDevice;
  },
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (v: boolean) => void, v: boolean) => fn(v),
}));
jest.mock('react-native-reanimated', () => ({
  SensorType: { ACCELEROMETER: 1 },
  useAnimatedSensor: () => {
    if (mockDenied) throw new Error('unavailable');
    return { sensor: {}, isAvailable: false };
  },
  useAnimatedReaction: (_: unknown, callback: typeof mockReaction) => {
    mockReaction = callback;
  },
  useSharedValue: (value: unknown) => ({ value }),
}));
it('offers no shake instructions on simulator, missing samples or a failed registration', () => {
  const onAvailable = jest.fn(),
    onShake = jest.fn();
  const ui = <GiftShake onAvailable={onAvailable} onShake={onShake} />;
  mockDevice = false;
  render(ui).unmount();
  mockDevice = true;
  const pending = render(ui);
  const empty = { x: 0, y: 0, z: 0 };
  act(() => mockReaction(empty, empty));
  pending.unmount();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mockDenied = true;
    render(ui).unmount();
  } finally {
    mockDenied = false;
    error.mockRestore();
  }
  expect(onAvailable).not.toHaveBeenCalledWith(true);
  expect(onShake).not.toHaveBeenCalled();
});
it('signals availability only on a fresh sample, sends one shake and ignores queued work after teardown', () => {
  const onAvailable = jest.fn(),
    onShake = jest.fn();
  const clock = jest.spyOn(performance, 'now');
  try {
    const v = render(<GiftShake onAvailable={onAvailable} onShake={onShake} />);
    const g = { x: 0, y: 0, z: -9.81 };
    act(() => mockReaction(g, null));
    expect(onAvailable).not.toHaveBeenCalled();
    act(() => {
      for (let i = 0; i < 60; i++) {
        clock.mockReturnValue(i * 32);
        mockReaction({ ...g, x: i === 25 ? 8 : i === 35 ? -8 : 0 }, g);
      }
    });
    expect(onAvailable).toHaveBeenCalledWith(true);
    expect(onShake).toHaveBeenCalledTimes(1);
    v.unmount();
    expect(onAvailable).toHaveBeenLastCalledWith(false);
    const again = render(<GiftShake onAvailable={onAvailable} onShake={onShake} />);
    again.unmount();
    act(() => mockReaction(g, g));
    expect(onAvailable).toHaveBeenLastCalledWith(false);
  } finally {
    clock.mockRestore();
  }
});
