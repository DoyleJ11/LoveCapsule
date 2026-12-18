import { act, fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, AppState, StyleSheet, View } from 'react-native';
import * as api from '../api';
import { Journey } from '../Journey';
import { titles } from '../stops';

jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView', Marker: 'Marker' }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');
jest.mock('../GiftShake', () => ({ GiftShake: () => null }));
jest.mock('../Player', () => ({ Player: () => null }));
jest.mock('../photo', () => ({}));
jest.mock('../../../lib/secure-storage', () => ({ encryptedStorage: {} }));
jest.mock('../api', () => ({ ...jest.requireActual('../api'), read: jest.fn(), visit: jest.fn() }));
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));

const live = { mode: 'live', organizer: false, run: 'demo' } as const;
const welcome = { ...live, available: true, version: 1, intro: 'A walk together', beganAt: null };
const chapters = Object.fromEntries(
  Object.keys(titles).map((id, i) => [
    id,
    {
      order: i + 1,
      pin: { lat: 49 + i / 50, lng: -123, radiusM: 75 },
      bonus: i === 1,
      completion: null,
      location: null,
    },
  ])
);
const started = { ...welcome, version: 2, beganAt: '2026-12-20T07:00:00Z', chapters };
const read = api.read as jest.Mock,
  visit = api.visit as jest.Mock;
const project = jest.fn(),
  open = jest.fn(),
  back = jest.fn();
const screen = (run: string = live.run) => (
  <View>
    <Journey
      key={run}
      owner="actor"
      run={run === live.run ? live : { ...live, run }}
      open={open}
      back={back}
    />
  </View>
);
const skip = { name: 'Skip animation' };
const begin = { name: 'Begin our adventure' };
type Screen = ReturnType<typeof render>;
const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  // Jest otherwise completes native-driver animations on the next tick.
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    let end: ReturnType<typeof setTimeout>;
    return {
      start: (done?: Animated.EndCallback) => {
        end = setTimeout(() => done?.({ finished: true }), config.duration);
      },
      stop: () => clearTimeout(end),
      reset: jest.fn(),
    } as Animated.CompositeAnimation;
  });
  mockFocused = true;
  Object.defineProperty(AppState, 'currentState', {
    value: 'active',
    configurable: true,
    writable: true,
  });
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  visit.mockReset().mockResolvedValue({ version: 2 });
  read.mockReset().mockResolvedValue(welcome);
  project.mockReset().mockResolvedValue({ x: 284, y: 313 });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function intro() {
  const view = render(screen(), {
    createNodeMock: ({ type }) => (type === 'MapView' ? { pointForCoordinate: project } : null),
  });
  await advance(0);
  const layout = (x: number, y: number, width: number, height: number) => ({
    nativeEvent: { layout: { x, y, width, height } },
  });
  fireEvent(view.getByTestId('welcome-message'), 'layout', layout(24, 16, 345, 531));
  fireEvent(view.getByTestId('welcome-heart'), 'layout', layout(0, 386, 345, 16));
  return view;
}
async function enter() {
  const view = await intro();
  read.mockResolvedValue(started);
  await act(async () => fireEvent.press(view.getByRole('button', begin)));
  return view;
}
async function ready(v: Screen) {
  const map = v.UNSAFE_getByType('MapView' as never);
  fireEvent(v.getByTestId('welcome-overlay', { includeHiddenElements: true }), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 393, height: 659 } },
  });
  fireEvent(map, 'layout', { nativeEvent: { layout: { x: 0, y: 54, width: 393, height: 408 } } });
  await act(async () => fireEvent(map, 'mapReady'));
}
const mask = (v: Screen) => v.queryByTestId('map-opening', { includeHiddenElements: true });
const overlay = (v: Screen) => v.queryByTestId('welcome-overlay', { includeHiddenElements: true });

it('posts Begin just once, requires the refreshed status and hands off to the measured pier', async () => {
  const v = await intro();
  let grant!: (receipt: { version: number }) => void;
  visit.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    })
  );
  const button = v.getByRole('button', begin);
  act(() => {
    fireEvent.press(button);
    fireEvent.press(button);
  });
  expect(visit).toHaveBeenCalledTimes(1);
  expect(visit).toHaveBeenCalledWith(live, undefined, { action: 'begin' });
  expect(button).toBeDisabled();
  await advance(1600);
  expect(v.queryByText('White Rock Pier')).toBeNull();
  expect(overlay(v)).toBeNull();
  read.mockResolvedValue(started);
  await act(async () => grant({ version: 2 }));
  expect(overlay(v)?.props.pointerEvents).toBe('none');
  expect(v.queryByRole('button', begin)).toBeNull();
  expect(project).not.toHaveBeenCalled();
  await ready(v);
  expect(project).toHaveBeenCalledWith({ latitude: 49, longitude: -123 });
  await advance(550);
  const clock = jest.mocked(Animated.timing).mock.calls[0][0] as Animated.Value;
  act(() => clock.setValue(550));
  const style = StyleSheet.flatten(mask(v)!.props.style);
  expect(style.left + style.width / 2).toBe(284);
  expect(style.top + style.height / 2).toBe(367);
  expect(v.UNSAFE_getAllByType('Marker' as never)).toHaveLength(6);
  expect(v.getByRole('button', skip)).toBeEnabled();
  await advance(950);
  expect(overlay(v)).toBeNull();
  expect(v.getByText('White Rock Pier')).toBeTruthy();
  expect(open).not.toHaveBeenCalled();
  expect(visit).toHaveBeenCalledTimes(1);
  expect(v.UNSAFE_getByType('MapView' as never).props.showsUserLocation).toBe(false);
});

it('reuses the warm native map with no interactive pins or location request before Begin', async () => {
  const v = await intro();
  const map = v.UNSAFE_getByType('MapView' as never);
  expect(map.props.showsUserLocation).toBe(false);
  expect(v.UNSAFE_queryAllByType('Marker' as never)).toHaveLength(0);
  expect(v.queryByText('View chapter')).toBeNull();
  const region = map.props.region;
  fireEvent(map, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 393, height: 408 } } });
  await act(async () => fireEvent(map, 'mapReady'));
  expect(project).not.toHaveBeenCalled();
  expect(visit).not.toHaveBeenCalled();
  read.mockResolvedValue(started);
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  expect(v.UNSAFE_getByType('MapView' as never)).toBe(map);
  expect(map.props.region).not.toEqual(region);
  expect(v.UNSAFE_getAllByType('Marker' as never)).toHaveLength(6);
  expect(project).toHaveBeenCalledWith({ latitude: 49, longitude: -123 });
  expect(v.getByText('View chapter')).toBeTruthy();
});

it.each(['missing', 'invalid', 'outside', 'late'])(
  'keeps a usable map and list with %s projection',
  async (kind) => {
    if (kind === 'missing') project.mockRejectedValue(new Error('Unavailable'));
    if (kind === 'invalid') project.mockResolvedValue({ x: NaN, y: 11 });
    if (kind === 'outside') project.mockResolvedValue({ x: 418, y: 200 });
    const v = await enter();
    if (kind === 'late') await advance(450);
    await ready(v);
    expect(mask(v)).toBeNull();
    expect(overlay(v)).toBeTruthy();
    fireEvent.press(v.getByText('List'));
    expect(overlay(v)).toBeNull();
    expect(v.getAllByRole('button', { name: /^Visit / })).toHaveLength(6);
    fireEvent.press(v.getByRole('button', { name: /Visit Robson/ }));
    expect(open).toHaveBeenCalledWith('robson', false);
    fireEvent.press(v.getByText('Map'));
    expect(v.queryByRole('button', skip)).toBeNull();
    expect(visit).toHaveBeenCalledTimes(1);
  }
);

it('can skip before native readiness and select any pin without triggering arrival', async () => {
  const v = await enter();
  expect(v.getByLabelText('Loading map')).toBeTruthy();
  fireEvent.press(v.getByRole('button', skip));
  expect(overlay(v)).toBeNull();
  const markers = v.UNSAFE_getAllByType('Marker' as never);
  fireEvent.press(markers[4]);
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(v.getByText('View chapter'));
  expect(open).toHaveBeenCalledWith('robson', false);
  expect(visit).toHaveBeenCalledTimes(1);
});

it.each(['blur', 'background', 'reduce', 'pan', 'book'])(
  'cleans up on %s and never replays on return',
  async (reason) => {
    const v = await enter();
    await ready(v);
    await advance(540);
    expect(overlay(v)).toBeTruthy();
    const state = jest
      .mocked(AppState.addEventListener)
      .mock.calls.find(([kind]) => kind === 'change')![1];
    if (reason === 'blur') {
      mockFocused = false;
      v.rerender(screen());
    }
    if (reason === 'background') act(() => state('background'));
    if (reason === 'reduce') {
      const listeners = jest.mocked(AccessibilityInfo.addEventListener).mock.calls as unknown as [
        string,
        (enabled: boolean) => void,
      ][];
      const change = listeners.find(([kind]) => kind === 'reduceMotionChanged')![1];
      act(() => change(true));
    }
    if (reason === 'pan') fireEvent(v.UNSAFE_getByType('MapView' as never), 'panDrag');
    if (reason === 'book') fireEvent.press(v.getByText('Scrapbook'));
    expect(overlay(v)).toBeNull();
    if (reason === 'background') act(() => state('active'));
    if (reason === 'blur') {
      mockFocused = true;
      v.rerender(screen());
    }
    if (reason === 'book') fireEvent.press(v.getByText('Map'));
    await advance(0);
    expect(v.getByText('View chapter')).toBeTruthy();
    expect(overlay(v)).toBeNull();
    expect(visit).toHaveBeenCalledTimes(1);
  }
);

it('respects Reduce Motion from the start and leaves authorized stops interactive', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const v = await enter();
  expect(overlay(v)).toBeNull();
  expect(v.getByText('View chapter')).toBeTruthy();
  expect(v.queryByRole('button', skip)).toBeNull();
  expect(project).not.toHaveBeenCalled();
});

it('retries a failed Begin but retries only the read after an acknowledged offline refresh', async () => {
  const v = await intro();
  visit.mockRejectedValueOnce(new Error('network'));
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  expect(v.getByText(/Couldn’t confirm/)).toBeTruthy();
  expect(overlay(v)).toBeNull();
  read.mockRejectedValueOnce(new Error('network'));
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  expect(v.getByText(/Can’t refresh/)).toBeTruthy();
  expect(v.queryByText('White Rock Pier')).toBeNull();
  read.mockResolvedValue(started);
  await act(async () => fireEvent.press(v.getByText('Refresh adventure')));
  expect(v.getByText('View chapter')).toBeTruthy();
  expect(overlay(v)).toBeNull();
  expect(visit).toHaveBeenCalledTimes(2);
});

it('discards an outstanding receipt from a previous run', async () => {
  const v = await intro();
  let grant!: (receipt: { version: number }) => void;
  visit.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    })
  );
  fireEvent.press(v.getByRole('button', begin));
  v.rerender(screen('replacement'));
  await advance(0);
  await act(async () => grant({ version: 2 }));
  expect(read).toHaveBeenCalledTimes(2);
  expect(v.getByRole('button', begin)).toBeEnabled();
  expect(overlay(v)).toBeNull();
});

it('keeps the map private after a denied Begin', async () => {
  const v = await intro();
  visit.mockRejectedValueOnce(new api.Denied());
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  expect(v.getByText(/isn’t available/)).toBeTruthy();
  expect(v.queryByText('A walk together')).toBeNull();
  expect(v.queryByText('White Rock Pier')).toBeNull();
  expect(overlay(v)).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

it('cannot enter on a receipt alone or finish an old animation on a later resume', async () => {
  const v = await intro();
  read.mockResolvedValueOnce({ ...started, version: 1 });
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  await advance(1800);
  expect(v.getByText('Refresh adventure')).toBeTruthy();
  expect(v.queryByText('White Rock Pier')).toBeNull();
  expect(overlay(v)).toBeNull();
  const state = jest
    .mocked(AppState.addEventListener)
    .mock.calls.find(([kind]) => kind === 'change')![1];
  act(() => state('background'));
  read.mockResolvedValue(started);
  act(() => state('active'));
  await advance(0);
  expect(v.getByText('View chapter')).toBeTruthy();
  expect(overlay(v)).toBeNull();
  expect(visit).toHaveBeenCalledTimes(1);
});

it('keeps preview on its labeled list and does not replay on switching to map', async () => {
  const run = { mode: 'preview', organizer: true, run: 'sample-id' } as const;
  read.mockResolvedValueOnce({ ...welcome, ...run }).mockResolvedValue({ ...started, ...run });
  const v = render(<Journey owner="organizer" run={run} open={open} back={back} />);
  await advance(0);
  await act(async () => fireEvent.press(v.getByRole('button', begin)));
  expect(v.getByText(/Preview · sample-i/i)).toBeTruthy();
  expect(v.getAllByRole('button', { name: /^Visit / })).toHaveLength(6);
  expect(overlay(v)).toBeNull();
  fireEvent.press(v.getByText('Map'));
  expect(v.getByText('View chapter')).toBeTruthy();
  expect(overlay(v)).toBeNull();
  expect(project).not.toHaveBeenCalled();
  expect(visit).toHaveBeenCalledWith(run, undefined, { action: 'begin' });
});
