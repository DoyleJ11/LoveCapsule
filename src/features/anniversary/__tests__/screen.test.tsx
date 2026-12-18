import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Dimensions,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { Button } from '../cards';
import { Journey } from '../Journey';
import { PhotoMemory, PhotoMemoryContext } from '../photoMemory';
import { useState } from 'react';
import type { AdventureChapter } from '../../../types/adventure';
import * as api from '../api';
import { capture, restore, sendPhoto } from '../photo';
import { encryptedStorage } from '../../../lib/secure-storage';
jest.mock('react-native-maps', () => ({ __esModule: true, default: 'MapView', Marker: 'Marker' }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
let mockShake: (() => void) | undefined;
jest.mock('../GiftShake', () => ({
  GiftShake: ({
    onShake,
    onAvailable,
  }: {
    onShake: () => void;
    onAvailable: (ok: boolean) => void;
  }) => {
    require('react').useEffect(() => {
      mockShake = onShake;
      onAvailable(true);
      return () => {
        mockShake = undefined;
        onAvailable(false);
      };
    }, [onAvailable, onShake]);
    return null;
  },
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'new-id') }));
jest.mock('expo-file-system', () => ({
  Directory: class {
    create() {}
  },
  Paths: { document: 'private' },
}));
let mockVideo: {
  onFullscreenEnter: () => void;
  onFullscreenExit: () => void;
  nativeControls: boolean;
};
jest.mock('expo-video', () => ({
  useVideoPlayer: () => mockPlayer,
  VideoView: (props: typeof mockVideo) => {
    mockVideo = props;
    return null;
  },
}));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  read: jest.fn(),
  visit: jest.fn(),
  recover: jest.fn(),
  sign: jest.fn(),
  removePhoto: jest.fn(),
}));
jest.mock('../photo', () => ({ capture: jest.fn(), restore: jest.fn(), sendPhoto: jest.fn() }));
jest.mock('../../../lib/secure-storage', () => ({
  encryptedStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
const mockEvents = new Map<string, (payload: unknown) => void>();
const mockPlayer = {
  currentTime: 0,
  addListener: (event: string, fn: (payload: unknown) => void) => {
    mockEvents.set(event, fn);
    return { remove: () => mockEvents.delete(event) };
  },
  play: jest.fn(),
  replay: jest.fn(),
  pause: jest.fn(),
  replaceAsync: jest.fn(),
};
const read = api.read as jest.Mock,
  visit = api.visit as jest.Mock,
  sign = api.sign as jest.Mock;
const questions = [1, 2, 3].map((i) => ({
  id: 'q' + i,
  text: 'Question ' + i,
  options: [
    { id: 'a', text: 'First ' + i },
    { id: 'b', text: 'Second ' + i },
  ],
}));
const stamp = { source: 'gps', at: '2026-12-20T18:25:00Z' };
const base = {
  available: true,
  mode: 'preview',
  run: 'one',
  event: 'event',
  organizer: true,
  version: 1,
  beganAt: stamp.at,
};
const arrived = {
  location: stamp,
  activity: 'not_started',
  message: 'Morning walk',
  photos: [],
  questions,
  responses: {},
};
const unlocked = { video: stamp, canOpen: true };
const revealed = {
  ...unlocked,
  openedAt: stamp.at,
  reveal: { sender: 'Someone special', id: 'clip' },
};
function status(chapter: object, version = 2) {
  return { ...base, version, chapters: { 'white-rock': chapter } };
}
const memory = new Map<string, string>();
const one = { run: 'one', mode: 'preview', organizer: true } as const;
function TestNavigation({ id }: { id: string }) {
  const [selected, setSelected] = useState<{ chapter: AdventureChapter; book: boolean }>();
  const [run] = useState(() => ({ ...one, run: id }));
  return (
    <View>
      <Journey
        key={selected?.chapter ?? 'list'}
        owner="actor.pair"
        run={run}
        chapterId={selected?.chapter}
        startInBook={selected?.book}
        open={(chapter, book) => setSelected({ chapter, book })}
        back={() => setSelected(undefined)}
      />
    </View>
  );
}
const screen = (id = 'one') => (
  <View>
    <TestNavigation key={id} id={id} />
  </View>
);
async function openPier(view: ReturnType<typeof render>) {
  fireEvent.press(await view.findByRole('button', { name: /^(Visit|Revisit) White Rock Pier/ }));
  await view.findByText(/^(Stops|All pages)$/);
}
function renderedContent(view: ReturnType<typeof render>) {
  // The native refresh element contains circular React references. Only inspect rendered content.
  return JSON.stringify(view.toJSON(), (key, value) =>
    key === 'refreshControl' ? undefined : value
  );
}

function pull(v: ReturnType<typeof render>) {
  fireEvent(v.UNSAFE_getByType(RefreshControl), 'refresh');
}
const local = { request: 'op', file: { uri: 'file:///draft.jpg', delete: jest.fn() } };
beforeEach(() => {
  jest.clearAllMocks();
  memory.clear();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  (restore as jest.Mock).mockReset();
  (capture as jest.Mock).mockReset();
  (sendPhoto as jest.Mock).mockReset();
  sign.mockReset().mockResolvedValue('sample');
  Object.defineProperty(AppState, 'currentState', {
    value: 'active',
    configurable: true,
    writable: true,
  });
  (encryptedStorage.getItem as jest.Mock).mockImplementation(async (k) => memory.get(k) ?? null);
  (encryptedStorage.setItem as jest.Mock).mockImplementation(async (k, v) => memory.set(k, v));
  (encryptedStorage.removeItem as jest.Mock).mockImplementation(async (k) => memory.delete(k));
  read.mockResolvedValue(status(arrived));
  visit.mockResolvedValue({ version: 2 });
});
it('keeps a locked release neutral and requests a fix only after choosing the stop', async () => {
  read
    .mockRejectedValueOnce(new api.Denied())
    .mockResolvedValueOnce({ ...base, beganAt: null, intro: 'Test intro' })
    .mockResolvedValue(status({ pin: { radiusM: 150 } }));
  const view = render(screen());
  await view.findByText(/isn’t available/);
  expect(view.queryByText(/Pier/)).toBeNull();
  pull(view);
  await view.findByText('anniversary, my love.');
  fireEvent.press(await view.findByText('Begin our adventure'));
  await openPier(view);
  await view.findByText(/There's a surprise waiting for you!/);
  expect(visit).toHaveBeenCalledTimes(1);
  expect(view.queryByText('Question 1')).toBeNull();
  read.mockResolvedValue(status(arrived));
  fireEvent.press(view.getByText('Check arrival'));
  await view.findByText('Question 1');
  expect(visit).toHaveBeenLastCalledWith(one, 'white-rock', { action: 'arrive', radius: 150 });
  expect(sign).not.toHaveBeenCalled();
});
it('restores an unsent choice after remount, shows the explanation only after receipt and resumes', async () => {
  visit.mockRejectedValueOnce(new Error());
  const view = render(screen());
  await openPier(view);
  await waitFor(() => expect(view.getByText('First 1')).toBeEnabled());
  fireEvent.press(view.getByText('First 1'));
  await view.findByText(/confirmation is still pending/);
  expect(memory.has('preview.actor.pair.event.one.white-rock.answer')).toBe(true);
  expect(view.queryByText('Remember this?')).toBeNull();
  view.unmount();
  const next = render(screen());
  await openPier(next);
  const retry = await next.findByText('Retry answer');
  read.mockResolvedValue(
    status(
      {
        ...arrived,
        responses: { q1: 'a' },
        questions: [{ ...questions[0], explanation: 'Remember this?' }, ...questions.slice(1)],
      },
      3
    )
  );
  fireEvent.press(retry);
  await next.findByText('Remember this?');
  expect(next.queryByText('Question 2')).toBeNull();
  fireEvent.press(next.getByText('Next question'));
  expect(next.getByText('Question 2')).toBeTruthy();
  expect(next.queryByText('Remember this?')).toBeNull();
  expect(visit.mock.calls[0]).toEqual(visit.mock.calls[1]);
  expect(memory.size).toBe(0);
});
it.each(['Stops', 'Continue chapter'])(
  'leaves an eligible video for the map via %s with no recap',
  async (action) => {
    const back = jest.fn();
    const ready = { ...arrived, ...unlocked, activity: 'completed', canDone: true };
    setChapter('art-gallery', ready);
    const view = render(chapterScreen('art-gallery', false, back));
    fireEvent.press(await view.findByText('View message'));
    expect(sign).not.toHaveBeenCalled();
    setChapter('art-gallery', { ...ready, ...revealed }, 3);
    fireEvent.press(view.getByRole('button', { name: 'Open gift' }));
    await view.findByText('From Someone special');
    const play = await view.findByRole('button', { name: 'Play video' });
    expect(mockPlayer.play).not.toHaveBeenCalled();
    expect(view.queryByText('Continue chapter')).toBeNull();
    fireEvent.press(play);
    expect(mockPlayer.play).toHaveBeenCalledTimes(1);
    act(() => mockEvents.get('playToEnd')!(undefined));
    expect(view.queryByText(/Play video|A little hello|Visit chapter|Back to the map/)).toBeNull();
    expect(visit.mock.calls.map((args) => args[2])).toEqual([
      { action: 'open' },
      { action: 'done' },
    ]);
    fireEvent.press(view.getByText(action));
    expect(back).toHaveBeenCalledTimes(1);
  }
);
it('keeps remote reveal separate from arrival, opening, playback and Done. Retry renews without reopening', async () => {
  read.mockResolvedValue(status({ ...unlocked, pin: { radiusM: 50 }, reveal: revealed.reveal }));
  const view = render(screen());
  await openPier(view);
  expect(view.getByText('Check arrival')).toBeTruthy();
  expect(renderedContent(view)).not.toContain('Someone special');
  expect(view.queryByText('Mark chapter complete')).toBeNull();
  read.mockResolvedValue(status({ ...revealed, pin: { radiusM: 50 } }, 3));
  expect(sign).not.toHaveBeenCalled();
  sign.mockRejectedValueOnce(new Error()).mockResolvedValueOnce('renewed');
  fireEvent.press(view.getByText('View message'));
  fireEvent.press(view.getByRole('button', { name: 'Open gift' }));
  await view.findByText('From Someone special');
  expect(view.queryByText('Play video')).toBeNull();
  expect(view.getByText('Continue without video')).toBeTruthy();
  fireEvent.press(await view.findByText('Retry playback'));
  const play = await view.findByRole('button', { name: 'Play video' });
  expect(mockPlayer.play).not.toHaveBeenCalled();
  fireEvent.press(play);
  expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  expect(mockPlayer.replaceAsync).toHaveBeenCalledWith({
    uri: 'renewed',
    useCaching: false,
    contentType: 'progressive',
  });
  expect(visit).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(2);
});
it('permits Continue, Open and Done during photo failure. Restores the pending copy on the scrapbook', async () => {
  const done = { ...arrived, ...unlocked, canDone: true, activity: 'skipped' };
  read.mockResolvedValue(status(done));
  (capture as jest.Mock).mockResolvedValue(local);
  (sendPhoto as jest.Mock).mockRejectedValue(new Error());
  const view = render(screen());
  await openPier(view);
  fireEvent.press(await view.findByText('Take photo'));
  await view.findByText(/Couldn’t confirm this upload/);
  expect(local.file.delete).not.toHaveBeenCalled();
  (restore as jest.Mock).mockReturnValue(local);
  fireEvent.press(view.getByText('View message'));
  expect(view.queryByText('Retry upload')).toBeNull();
  expect(view.getByText('A message for you')).toBeTruthy();
  read.mockResolvedValue(status({ ...done, ...revealed }, 3));
  fireEvent.press(view.getByRole('button', { name: 'Open gift' }));
  await view.findByText('Continue without video');
  await waitFor(() => expect(visit).toHaveBeenCalledWith(one, 'white-rock', { action: 'done' }));
  expect(mockPlayer.play).not.toHaveBeenCalled();
  read.mockResolvedValue(status({ ...done, ...revealed, completion: stamp, canDone: false }, 4));
  fireEvent.press(view.getByText('Scrapbook'));
  await view.findByText('All pages');
  expect(view.queryByText(/Completed · .*Vancouver/)).toBeNull();
  expect(view.getByText('Retry upload')).toBeTruthy();
  expect(local.file.delete).not.toHaveBeenCalled();
  read.mockResolvedValue(
    status(
      {
        ...done,
        ...revealed,
        completion: stamp,
        canDone: false,
        photos: [
          {
            id: 'photo',
            status: 'current',
            slot: 'memory',
            request: 'op',
            version: 0,
            caption: 'Pier',
          },
        ],
      },
      5
    )
  );
  sign.mockResolvedValue('fixture');
  pull(view);
  await waitFor(() => expect(local.file.delete).toHaveBeenCalledTimes(1));
  expect(view.queryByText('Pier')).toBeNull();
  await view.findByLabelText('A photo by the water');
  expect(view.queryByText('Retry upload')).toBeNull();
});
it('rejects older snapshots, removes content on denial and ignores late results across runs', async () => {
  let resolve!: (value: unknown) => void;
  read
    .mockResolvedValueOnce(status({ ...arrived, ...revealed }, 5))
    .mockResolvedValueOnce(status({ ...arrived, ...revealed }, 5))
    .mockResolvedValueOnce(status(arrived, 4))
    .mockRejectedValueOnce(new api.Denied())
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    )
    .mockResolvedValue({ ...base, beganAt: null, intro: 'New preview' });
  const view = render(screen());
  fireEvent.press(await view.findByText('Scrapbook'));
  await openPier(view);
  await act(async () => {
    pull(view);
  });
  expect(view.getByText('Replay video')).toBeTruthy();
  pull(view);
  await view.findByText(/isn’t available/);
  expect(view.queryByText('Replay video')).toBeNull();
  pull(view);
  const pendingRead = read.mock.calls.at(-1)[2];
  view.rerender(screen('two'));
  expect(pendingRead.aborted).toBe(true);
  await view.findByText('New preview');
  await act(async () => resolve(status({ ...arrived, ...revealed }, 10)));
  expect(view.getByText('New preview')).toBeTruthy();
});

it('keeps dinner GPS distinct from the bypass and restores the scrapbook default after finale', async () => {
  const player = { run: 'live', mode: 'live', organizer: false } as const;
  const enter = jest.fn();
  read.mockResolvedValue({
    ...base,
    ...player,
    gpsBypass: true,
    chapters: { dinner: { order: 6, activity: 'not_started', pin: { radiusM: 150 } } },
  });
  const view = render(
    <Journey run={player} owner="user.pair" chapterId="dinner" open={enter} back={jest.fn()} />
  );
  fireEvent.press(await view.findByText('Check arrival'));
  expect(visit).toHaveBeenCalledWith(player, 'dinner', { action: 'arrive', radius: 150 });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(view.queryByText('Open my final capsule')).toBeNull();
  view.unmount();
  read.mockResolvedValue({
    ...base,
    ...player,
    scrapbook: true,
    chapters: { dinner: { order: 6, ...revealed } },
  });
  const next = render(<Journey run={player} owner="user.pair" open={enter} back={jest.fn()} />);
  await next.findByText('The memories we made');
  fireEvent.press(next.getByRole('button', { name: /Revisit The Mackenzie/ }));
  expect(enter).toHaveBeenCalledWith('dinner', true);
  expect(next.queryByText(/Someone special/)).toBeNull();
  fireEvent.press(next.getByText('Map'));
  expect(next.getByText(/Map unavailable/)).toBeTruthy();
});

it('checks the server at dinner even if the device calendar is wrong', async () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    const before = {
      ...base,
      now: '2026-12-21T03:14:59Z',
      nextBoundary: '2026-12-21T03:15:00Z',
      chapters: { dinner: { order: 6, pin: { radiusM: 150 } } },
    };
    read.mockResolvedValueOnce(before).mockResolvedValue({
      ...before,
      version: 2,
      nextBoundary: null,
      chapters: { dinner: { order: 6, ...unlocked, video: { ...stamp, source: 'time' } } },
    });
    const view = render(
      <Journey owner="user.pair" run={one} chapterId="dinner" open={jest.fn()} back={jest.fn()} />
    );
    await act(async () => jest.advanceTimersByTime(0));
    expect(view.queryByText('Open my final capsule')).toBeNull();
    await act(async () => jest.advanceTimersByTime(999));
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(1));
    expect(view.getByText('Open my final capsule')).toBeTruthy();
    expect(view.queryByText('Ready at 8:15 PM')).toBeNull();
    expect(view.queryByText('Check arrival')).toBeNull();
    expect(visit).not.toHaveBeenCalled();
    view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

const huntPrompts = ['silos', 'reminder', 'future-home', 'treat'].map((id, i) => ({
  id,
  text: 'Find ' + (i + 1),
}));
const picture = {
  id: 'new',
  slot: 'memory',
  request: 'photo-op',
  status: 'current',
  version: 0,
  caption: 'Saved caption',
};
function chapterScreen(id: AdventureChapter, book = false, back = jest.fn()) {
  return (
    <Journey
      run={one}
      chapterId={id}
      startInBook={book}
      owner="actor.pair"
      open={jest.fn()}
      back={back}
    />
  );
}
function setChapter(id: AdventureChapter, item: object, version = 2) {
  read.mockResolvedValue({ ...base, version, chapters: { [id]: item } });
}
it('warms only current photos for visited stops and uses them after a fresh chapter read', async () => {
  const photos = new PhotoMemory();
  const download = jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    blob: async () => ({ size: 42 }),
  } as Response);
  const create = URL.createObjectURL,
    revoke = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:temporary');
  URL.revokeObjectURL = jest.fn();
  const robson = {
    ...arrived,
    order: 1,
    original: 'original',
    photos: [picture, { ...picture, id: 'draft', status: 'pending' }],
  };
  read.mockResolvedValue({ ...base, scrapbook: true, chapters: { robson, dinner: { order: 2 } } });
  const view = render(
    <View>
      <PhotoMemoryContext.Provider value={photos}>
        <Journey owner="actor.pair" run={one} open={jest.fn()} back={jest.fn()} />
      </PhotoMemoryContext.Provider>
    </View>
  );
  try {
    await waitFor(() => expect(photos.get(one, 'new')).toBeDefined());
    expect(sign.mock.calls.map(([, id]) => id)).toEqual(['original', 'new']);
    expect(read.mock.calls.map(([, id]) => id)).toEqual([undefined, 'robson']);
    expect(download).toHaveBeenCalledWith('sample', expect.objectContaining({ cache: 'no-store' }));
    expect(photos.get({ ...one }, 'new')).toBeUndefined();
    setChapter('robson', robson);
    view.rerender(
      <View>
        <PhotoMemoryContext.Provider value={photos}>
          <Journey
            key="page"
            owner="actor.pair"
            run={one}
            chapterId="robson"
            startInBook
            open={jest.fn()}
            back={jest.fn()}
          />
        </PhotoMemoryContext.Provider>
      </View>
    );
    const image = await view.findByLabelText('Our new rink photo');
    expect(image.props.source.uri).toBe('blob:temporary');
    expect(sign).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(3);
    fireEvent(image, 'error');
    await waitFor(() => expect(sign).toHaveBeenCalledTimes(3));
    expect(view.getByLabelText('Our new rink photo').props.source.uri).toBe('sample');
    photos.clear();
    expect(photos.get(one, 'new')).toBeUndefined();
  } finally {
    view.unmount();
    photos.clear();
    download.mockRestore();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
});
it('cancels photo preparation on access loss and discards late results', async () => {
  const photos = new PhotoMemory();
  const controller = new AbortController();
  let resolve!: (value: string) => void;
  setChapter('robson', { ...arrived, original: 'original' });
  sign.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const warm = photos.warm(one, ['robson'], 1, controller);
  await waitFor(() => expect(sign).toHaveBeenCalledTimes(1));
  photos.clear();
  resolve('late');
  await warm;
  expect(controller.signal.aborted).toBe(true);
  expect(photos.get(one, 'original')).toBeUndefined();
  read.mockRejectedValueOnce(new api.Denied());
  const next = new AbortController();
  await photos.warm(one, ['robson', 'dinner'], 2, next);
  expect(next.signal.aborted).toBe(true);
  expect(sign).toHaveBeenCalledTimes(1);
});
it.each([
  ['portrait', 900, 1600, unlocked],
  ['square', 1000, 1000, revealed],
  ['panorama', 1800, 600, revealed],
] as const)(
  'fits the whole %s dinner photo before and after loading',
  async (_, width, height, chapter) => {
    setChapter('dinner', { ...chapter, photos: [picture] });
    const view = render(chapterScreen('dinner', true));
    const image = await view.findByLabelText('Dinner together');
    expect(image.props.resizeMode).toBe('contain');
    fireEvent(image, 'load', { nativeEvent: { source: { width, height } } });
    const fit = StyleSheet.flatten(image.props.style);
    expect(fit.aspectRatio).toBeCloseTo(width / height);
    expect(fit.maxHeight).toBeLessThan(Dimensions.get('window').height / 2);
    expect(fit.maxWidth).toBeCloseTo((fit.maxHeight * width) / height);
    expect(sign).toHaveBeenCalledTimes(1);
  }
);

it('shows the entire saved find in both the print and its editor', async () => {
  setChapter('granville', {
    ...arrived,
    prompts: huntPrompts,
    photos: [{ ...picture, slot: 'silos' }],
  });
  const view = render(chapterScreen('granville', true));
  expect((await view.findByLabelText('Find 1')).props.resizeMode).toBe('contain');
  fireEvent.press(view.getByRole('button', { name: 'Edit photo · Find 1' }));
  await view.findByText('Retake photo');
  const image = await view.findByLabelText('Find 1');
  expect(image.props.resizeMode).toBe('contain');
  fireEvent(image, 'load', { nativeEvent: { source: { width: 900, height: 1200 } } });
  expect(image).toHaveStyle({ aspectRatio: 0.75 });
});

it('retries the exact removal across restart and protects a newer version', async () => {
  const edit = api.removePhoto as jest.Mock;
  edit.mockRejectedValueOnce(new Error('offline'));
  setChapter('dinner', { ...unlocked, photos: [picture] });
  const view = render(chapterScreen('dinner', true));
  fireEvent.press(await view.findByText('Edit photo'));
  expect(view.queryByText('Saved caption')).toBeNull();
  fireEvent.press(await view.findByText('Remove photo'));
  fireEvent.press(view.getByText('Remove from scrapbook'));
  await view.findByText('Retry photo change');
  view.unmount();
  const again = render(chapterScreen('dinner', true));
  edit.mockRejectedValueOnce(new api.Conflict());
  const retry = await again.findByText('Retry photo change');
  setChapter(
    'dinner',
    { ...unlocked, photos: [{ ...picture, version: 1, caption: 'Changed elsewhere' }] },
    3
  );
  fireEvent.press(retry);
  await again.findByText(/scrapbook has changed/);
  expect(edit.mock.calls[0]).toEqual(edit.mock.calls[1]);
  expect(again.queryByText(/Changed elsewhere/)).toBeNull();
  expect(again.queryByText('Retry photo change')).toBeNull();
  fireEvent.press(again.getByText('Keep latest photo'));
  fireEvent.press(await again.findByText('Edit photo'));
  await waitFor(() => expect(again.getByText('Choose image')).toBeEnabled());
  expect(memory.size).toBe(0);
});

it('recovers a received removal without deleting a newer photo or retrying the change', async () => {
  const key = 'preview.actor.pair.event.one.dinner.edit';
  memory.set(key, JSON.stringify({ id: picture.id, version: 0, caption: null }));
  setChapter('dinner', { ...unlocked, photos: [] });
  const view = render(chapterScreen('dinner', true));
  await waitFor(() => expect(view.getByText('Choose photo')).toBeEnabled());
  expect(memory.has(key)).toBe(false);
  view.unmount();
  memory.set(key, JSON.stringify({ id: picture.id, version: 0, caption: null }));
  setChapter('dinner', { ...unlocked, photos: [{ ...picture, id: 'replacement' }] });
  const next = render(chapterScreen('dinner', true));
  await next.findByText('Keep latest photo');
  expect(next.queryByText('Retry photo change')).toBeNull();
  expect(api.removePhoto).not.toHaveBeenCalled();
});

it('never retries a legacy text edit as a removal', async () => {
  const key = 'preview.actor.pair.event.one.dinner.edit';
  memory.set(key, JSON.stringify({ id: picture.id, version: 0, caption: 'Private text' }));
  setChapter('dinner', { ...unlocked, photos: [picture] });
  const view = render(chapterScreen('dinner', true));
  const keep = await view.findByText('Keep latest photo');
  expect(view.queryByText(/Private text|Saved caption|Retry photo change/)).toBeNull();
  fireEvent.press(keep);
  await view.findByText('Edit photo');
  expect(api.removePhoto).not.toHaveBeenCalled();
  expect(memory.has(key)).toBe(false);
});
it('keeps the photo if the local removal cannot be stored', async () => {
  setChapter('dinner', { ...unlocked, photos: [picture] });
  const view = render(chapterScreen('dinner', true));
  fireEvent.press(await view.findByText('Edit photo'));
  fireEvent.press(await view.findByText('Remove photo'));
  (encryptedStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('full'));
  fireEvent.press(view.getByText('Remove from scrapbook'));
  await view.findByText(/couldn’t keep a draft/i);
  await view.findByLabelText('Dinner together');
  expect(api.removePhoto).not.toHaveBeenCalled();
});
it('never sends a late capture or a destructive confirmation to a different run', async () => {
  let resolve!: (v: unknown) => void;
  (capture as jest.Mock).mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    })
  );
  {
    setChapter('dinner', { ...unlocked, photos: [picture] });
    const view = render(chapterScreen('dinner', true));
    fireEvent.press(await view.findByText('Edit photo'));
    fireEvent.press(await view.findByText('Remove photo'));
    const remove = view
      .UNSAFE_getAllByType(Button)
      .find((b) => b.props.title === 'Remove from scrapbook')!.props.onPress;
    expect(api.removePhoto).not.toHaveBeenCalled();
    fireEvent.press(view.getByText('Cancel'));
    await view.findByLabelText('Dinner together');
    fireEvent.press(view.getByText('Retake photo'));
    view.unmount();
    await act(async () => {
      remove();
      resolve(local);
    });
    expect(sendPhoto).not.toHaveBeenCalled();
    expect(api.removePhoto).not.toHaveBeenCalled();
    expect(local.file.delete).not.toHaveBeenCalled();
  }
});

it('aborts a stale media read and scrubs the chapter immediately on a rejected renewal', async () => {
  let resolve!: (v: string) => void;
  sign.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    })
  );
  setChapter('dinner', { ...revealed, photos: [picture] });
  const view = render(chapterScreen('dinner', true));
  await view.findByText('Replay video');
  const signal = sign.mock.calls[0][2];
  sign.mockRejectedValueOnce(new api.Denied());
  fireEvent.press(view.getByText('Replay video'));
  await view.findByText(/isn’t available/);
  expect(signal.aborted).toBe(true);
  await act(async () => resolve('expired'));
  expect(view.queryByDisplayValue('Saved caption')).toBeNull();
  expect(mockPlayer.play).not.toHaveBeenCalled();
});
it('buffers an opened scrapbook clip once and waits for Replay before playing', async () => {
  setChapter('dinner', { ...revealed, photos: [] });
  const view = render(chapterScreen('dinner', true));
  const button = await view.findByText('Replay video');
  await waitFor(() => expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1));
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(view.queryByText('Loading video…')).toBeNull();
  fireEvent.press(button);
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(1));
  mockPlayer.currentTime = 12;
  fireEvent.press(view.getByText('Back to scrapbook'));
  expect(mockPlayer.pause).toHaveBeenCalled();
  expect(mockPlayer.currentTime).toBe(0);
  fireEvent.press(view.getByText('Replay video'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(2));
  expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(1);
});

it('renews a stale buffered clip before replay', async () => {
  setChapter('dinner', { ...revealed, photos: [] });
  const view = render(chapterScreen('dinner', true));
  const button = await view.findByText('Replay video');
  await waitFor(() => expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
  try {
    fireEvent.press(button);
    await waitFor(() => expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(2));
    expect(mockPlayer.play).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('renews after a player error at the last position, pauses on exit and ignores late playback', async () => {
  setChapter('dinner', { ...revealed, photos: [] });
  const view = render(chapterScreen('dinner', true));
  fireEvent.press(await view.findByText('Replay video'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(1));
  act(() => {
    mockEvents.get('timeUpdate')!({ currentTime: 19 });
    mockEvents.get('statusChange')!({ status: 'error' });
  });
  fireEvent.press(await view.findByText('Retry playback'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(2));
  expect(mockPlayer.currentTime).toBe(19);
  expect(sign).toHaveBeenCalledTimes(2);
  let resolve!: (url: string) => void;
  sign.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    })
  );
  fireEvent.press(view.getByText('Back to scrapbook'));
  // Whether or not the reader had time to preload, exercise an in-flight renewal.
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
  try {
    fireEvent.press(view.getByText('Replay video'));
    expect(sign).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
  }
  mockPlayer.pause.mockClear();
  view.unmount();
  expect(mockPlayer.pause).toHaveBeenCalled();
  await act(async () => resolve('late'));
  expect(mockPlayer.play).toHaveBeenCalledTimes(2);
  expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(2);
});

it('shows only saved hunt thumbnails and distinguishes a completed find from an upload', async () => {
  const chapter = {
    ...arrived,
    prompts: huntPrompts,
    activity: 'in_progress',
    responses: { silos: 'photo', reminder: 'manual' },
    photos: [
      { ...picture, slot: 'silos' },
      { ...picture, id: 'pending-photo', slot: 'treat', status: 'pending' },
    ],
  };
  setChapter('granville', chapter);
  const view = render(chapterScreen('granville'));
  const image = await view.findByLabelText('Find 1');
  expect(image.props.source.uri).toBe('sample');
  expect(image.props.resizeMode).toBe('contain');
  expect(sign).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledWith(one, 'new', expect.any(AbortSignal));
  expect(view.getByRole('button', { name: 'Find 1, Done · Photo saved' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'Find 2, Done · Add photo later' })).toBeTruthy();
  expect(view.getAllByText('Find a photo')).toHaveLength(2);
  fireEvent(image, 'error');
  expect(view.queryByText('Retry photo')).toBeNull();
  fireEvent.press(view.getByText('Find 1'));
  await view.findByText('Choose image');
  expect(view.queryByLabelText('Photo caption')).toBeNull();
  expect(view.queryByText('Back to finds')).toBeNull();
  fireEvent.press(view.getByText('Finds'));
  await view.findByText('Granville Island / 2 of 4');
  expect(visit).not.toHaveBeenCalled();
});

it('automatically confirms a recovered saved photo once and waits for the server before counting it', async () => {
  setChapter('granville', {
    ...arrived,
    prompts: huntPrompts,
    photos: [{ ...picture, slot: 'silos' }],
  });
  const view = render(chapterScreen('granville'));
  await view.findByLabelText('Find 1');
  expect(view.getByText('Granville Island / 0 of 4')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Find 1, Photo saved' })).toBeTruthy();
  expect(view.queryByText('Done · Photo saved')).toBeNull();
  await waitFor(() =>
    expect(visit).toHaveBeenCalledWith(one, 'granville', {
      action: 'answer',
      answer: { question: 'silos', option: 'photo' },
    })
  );
  setChapter(
    'granville',
    {
      ...arrived,
      prompts: huntPrompts,
      photos: [{ ...picture, slot: 'silos' }],
      responses: { silos: 'photo' },
    },
    3
  );
  pull(view);
  await view.findByText('Done · Photo saved');
  expect(visit).toHaveBeenCalledTimes(1);
});

it('counts the fourth find after upload confirmation without a second tap and preserves the saved answer on retake', async () => {
  const before = {
    ...arrived,
    prompts: huntPrompts,
    activity: 'in_progress',
    responses: { silos: 'photo', reminder: 'manual', 'future-home': 'manual' },
  };
  const received = { ...before, photos: [{ ...picture, slot: 'treat', request: local.request }] };
  setChapter('granville', before);
  (capture as jest.Mock).mockResolvedValueOnce(local);
  (sendPhoto as jest.Mock).mockResolvedValueOnce({ version: 3 });
  const view = render(chapterScreen('granville'));
  fireEvent.press(await view.findByText('Find 4'));
  await waitFor(() => expect(view.getByText('Choose photo')).toBeEnabled());
  setChapter(
    'granville',
    {
      ...received,
      ...unlocked,
      canDone: true,
      activity: 'completed',
      responses: { ...before.responses, treat: 'photo' },
    },
    4
  );
  read.mockResolvedValueOnce({ ...base, version: 3, chapters: { granville: received } });
  fireEvent.press(view.getByText('Choose photo'));
  await view.findByText('View message');
  expect(visit.mock.calls).toEqual([
    [one, 'granville', { action: 'answer', answer: { question: 'treat', option: 'photo' } }],
  ]);
  fireEvent.press(view.getByRole('button', { name: 'Edit photo · Find 4' }));
  await view.findByText('Remove photo');
  expect(view.queryByText('View message')).toBeNull();
  expect(view.queryByText('Mark done with photo')).toBeNull();
  fireEvent.press(view.getByText('Finds'));
  await view.findByText('View message');
  expect(visit).toHaveBeenCalledTimes(1);
});
it('attests all four finds independently, including an upload failure, and preserves empty collage slots', async () => {
  const items = { ...arrived, prompts: huntPrompts };
  setChapter('granville', items);
  (capture as jest.Mock).mockResolvedValueOnce(local);
  (sendPhoto as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  const view = render(chapterScreen('granville'));
  await view.findByText('Granville Island / 0 of 4');
  expect(view.queryByText('Open video')).toBeNull();
  fireEvent.press(view.getByText('Find 1'));
  await waitFor(() => expect(view.getByText('Take photo')).toBeEnabled());
  fireEvent.press(view.getByText('Take photo'));
  await view.findByText(/Couldn’t confirm this upload/);
  expect(capture).toHaveBeenCalledWith(
    'preview.actor.pair.event.one.granville.silos',
    true,
    undefined
  );
  expect(sendPhoto).toHaveBeenCalledWith(
    one,
    { chapter: 'granville', slot: 'silos' },
    local,
    expect.any(AbortSignal),
    expect.any(Function)
  );
  (restore as jest.Mock).mockImplementation((scope: string) =>
    scope.endsWith('.silos') ? local : undefined
  );
  const responses: Record<string, string> = {};
  for (const [i, p] of huntPrompts.entries()) {
    if (i) fireEvent.press(view.getByText('Find ' + (i + 1)));
    const label = 'Mark done without photo';
    expect(view.queryByText('Mark done with photo')).toBeNull();
    const button = view.getAllByText(label)[0];
    await waitFor(() => expect(button).toBeEnabled());
    expect(view.queryByText('Open video')).toBeNull();
    responses[p.id] = 'manual';
    setChapter(
      'granville',
      {
        ...items,
        responses: { ...responses },
        activity: i === 3 ? 'completed' : 'in_progress',
        ...(i === 3
          ? { ...unlocked, canDone: true, photos: [{ ...picture, slot: 'reminder' }] }
          : {}),
      },
      3 + i
    );
    fireEvent.press(button);
    if (i === 3) await view.findByText('View message');
    else await view.findByText('Granville Island / ' + (i + 1) + ' of 4');
    expect(visit).toHaveBeenLastCalledWith(one, 'granville', {
      action: 'answer',
      answer: { question: p.id, option: responses[p.id] },
    });
  }
  expect(view.getByText('View message')).toBeTruthy();
  expect(view.queryByText('Mark chapter complete')).toBeNull();
  expect(view.queryByText('Saved caption')).toBeNull();
  expect(view.getAllByText('Add photo')).toHaveLength(3);
  expect(view.queryByText('Marked done')).toBeNull();
  expect(view.getByText('Waiting to upload from this phone')).toBeTruthy();
  expect(local.file.delete).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: 'Add photo · Find 1' }));
  await view.findByText('Retry upload');
  expect(restore).toHaveBeenLastCalledWith('preview.actor.pair.event.one.granville.silos');
});
it('resumes the exact hunt attestation after losing its reply, without changing an earlier find', async () => {
  setChapter('granville', {
    ...arrived,
    prompts: huntPrompts,
    responses: { silos: 'manual' },
    activity: 'in_progress',
  });
  visit.mockRejectedValueOnce(new Error('lost'));
  const view = render(chapterScreen('granville'));
  await view.findByText('Granville Island / 1 of 4');
  fireEvent.press(view.getByText('Find 2'));
  await waitFor(() => expect(view.getAllByText('Mark done without photo')[0]).toBeEnabled());
  fireEvent.press(view.getAllByText('Mark done without photo')[0]);
  await view.findByText(/confirmation is still pending/);
  expect(memory.has('preview.actor.pair.event.one.granville.reminder.answer')).toBe(true);
  view.unmount();
  const next = render(chapterScreen('granville'));
  fireEvent.press(await next.findByText('Find 2'));
  const retry = await next.findByText('Retry activity');
  setChapter(
    'granville',
    { ...arrived, prompts: huntPrompts, responses: { silos: 'manual', reminder: 'manual' } },
    3
  );
  fireEvent.press(retry);
  expect(next.queryByText('Marked done')).toBeNull();
  await next.findByText('Granville Island / 2 of 4');
  expect(visit.mock.calls[0]).toEqual(visit.mock.calls[1]);
  expect(memory.size).toBe(0);
});
it.each(['head-spa', 'art-gallery', 'robson'] as const)(
  'keeps %s simple and allows continuation without a photo',
  async (id) => {
    setChapter(id, arrived);
    const back = jest.fn();
    const view = render(chapterScreen(id, false, back));
    const action = await view.findByText(
      id === 'head-spa' ? 'Finish activity' : 'Continue without photo'
    );
    expect(view.getByText('A note from Jack')).toBeTruthy();
    expect(view.getByText(arrived.message)).toBeTruthy();
    expect(view.queryByText('Our little quiz')).toBeNull();
    expect(view.queryByText('Open video')).toBeNull();
    await waitFor(() => expect(action).toBeEnabled());
    setChapter(
      id,
      { ...arrived, activity: 'completed', canDone: true, ...(id === 'head-spa' ? {} : unlocked) },
      3
    );
    fireEvent.press(action);
    if (id === 'head-spa')
      await waitFor(() => expect(visit).toHaveBeenCalledWith(one, id, { action: 'done' }));
    else await view.findByText('A message for you');
    expect(view.queryByText('Mark chapter complete')).toBeNull();
    expect(visit).toHaveBeenCalledWith(one, id, {
      action: 'answer',
      answer: { question: 'visit', option: id === 'head-spa' ? 'finish' : 'manual' },
    });
    if (id === 'head-spa') await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    expect(view.queryByText('View message')).toBeNull();
    if (id !== 'head-spa') expect(view.getByRole('button', { name: 'Open gift' })).toBeTruthy();
    expect(sendPhoto).not.toHaveBeenCalled();
  }
);
it('shows the private original and recreation together, preserving the previous photo during a failed retake', async () => {
  sign.mockResolvedValue('private-fixture');
  setChapter('robson', {
    ...arrived,
    original: 'old',
    originalDescription: 'The original fixture',
    photos: [picture],
  });
  (capture as jest.Mock).mockResolvedValueOnce({ ...local, replaces: picture.id, version: 0 });
  (sendPhoto as jest.Mock).mockRejectedValueOnce(new Error('lost'));
  const view = render(chapterScreen('robson', true));
  expect((await view.findByLabelText('The original fixture')).props.resizeMode).toBe('contain');
  await view.findByLabelText('Our new rink photo');
  expect(sign).toHaveBeenCalledWith(one, 'old', expect.any(AbortSignal));
  expect(sign).toHaveBeenCalledWith(one, 'new', expect.any(AbortSignal));
  fireEvent.press(view.getByText('Edit photo'));
  fireEvent.press(view.getByText('Retake photo'));
  await view.findByText('Retry upload');
  await view.findByLabelText('Our new rink photo');
  expect(view.getByLabelText('Local photo draft').props.resizeMode).toBe('contain');
  expect(view.queryByLabelText('The original fixture')).toBeNull();
  expect(view.queryByText('Saved caption')).toBeNull();
  expect(capture).toHaveBeenCalledWith('preview.actor.pair.event.one.robson', true, picture);
  expect(visit).not.toHaveBeenCalled();
});
it('opens the time-only finale with no GPS, exposes the letter only after opening and does not autoplay', async () => {
  const gift = { ...revealed.reveal, letter: 'Fixture letter' };
  setChapter('dinner', { ...unlocked, photos: [], reveal: gift });
  const view = render(chapterScreen('dinner'));
  const open = await view.findByText('Open my final capsule');
  expect(view.queryByText('Check arrival')).toBeNull();
  expect(renderedContent(view)).not.toContain('Fixture letter');
  expect(renderedContent(view)).not.toContain(gift.sender);
  setChapter('dinner', { ...revealed, photos: [], reveal: gift, canDone: true }, 3);
  fireEvent.press(open);
  await view.findByText('Fixture letter');
  expect(view.queryByText('Add a dinner photo')).toBeNull();
  expect(view.queryByText('A little hello')).toBeNull();
  expect(view.getByText('Play video')).toBeTruthy();
  expect(visit).toHaveBeenCalledTimes(1);
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Play video'));
  const back = await view.findByText('Back to letter');
  expect(view.queryByText('Fixture letter')).toBeNull();
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(1));
  expect(visit).toHaveBeenCalledWith(one, 'dinner', { action: 'done' });
  fireEvent.press(back);
  expect(view.getByText('Fixture letter')).toBeTruthy();
  expect(view.queryByText('Back to letter')).toBeNull();
  expect(view.queryByText('Add a dinner photo')).toBeNull();
});
it.each([false, true])(
  'allows skipping the opening and respects reduced motion %s',
  async (reduced) => {
    const setting = jest
      .mocked(AccessibilityInfo.isReduceMotionEnabled)
      .mockResolvedValueOnce(reduced);
    // Hold the native animation open until the user skips it.
    const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
      start: jest.fn(),
      stop: jest.fn(),
      reset: jest.fn(),
    } as Animated.CompositeAnimation);
    try {
      setChapter('art-gallery', { ...arrived, ...unlocked });
      const view = render(chapterScreen('art-gallery'));
      fireEvent.press(await view.findByText('View message'));
      if (!reduced) await view.findByText(/gentle shake/);
      const open = view.getByRole('button', { name: 'Open gift' });
      setChapter('art-gallery', { ...arrived, ...revealed }, 3);
      fireEvent.press(open);
      if (!reduced) fireEvent.press(await view.findByText('Skip animation'));
      await view.findByText('From Someone special');
      expect(view.queryByText('Skip animation')).toBeNull();
      expect(setting).toHaveBeenCalled();
      expect(timing.mock.calls.length > 0).toBe(!reduced);
      await view.findByRole('button', { name: 'Play video' });
      expect(mockPlayer.play).not.toHaveBeenCalled();
      fireEvent.press(view.getByText('Continue without video'));
      await view.findByText('Continue without photo');
      expect(view.queryByText('Skip animation')).toBeNull();
      expect(visit).toHaveBeenCalledTimes(1);
    } finally {
      timing.mockRestore();
    }
  }
);

const partner = { run: 'shared-run', mode: 'live', organizer: true } as const;
function sharedScreen(chapterId?: AdventureChapter) {
  return (
    <Journey
      owner="organizer.pair"
      run={partner}
      chapterId={chapterId}
      open={jest.fn()}
      back={jest.fn()}
    />
  );
}

it('uses a pin hint from the selected private revision without revealing the note', async () => {
  read.mockResolvedValue(
    status({
      order: 1,
      pin: { lat: 1, lng: 2, radiusM: 100 },
      mapHint: 'Meet at the starting line',
      message: 'Private activity copy',
    })
  );
  const view = render(<Journey run={one} owner="user.pair" open={jest.fn()} back={jest.fn()} />);
  fireEvent.press(await view.findByText('Map'));
  await view.findByText('Meet at the starting line');
  expect(view.queryByText('Private activity copy')).toBeNull();
});

it('restores the book after a finale received on refresh, even after manually returning to the map', async () => {
  const stops = {
    'white-rock': { order: 1, activity: 'skipped', completion: stamp },
    'head-spa': { order: 2, bonus: true },
    granville: { order: 3, activity: 'in_progress', pageTitle: 'Four keepsakes' },
    'art-gallery': { order: 4 },
    robson: { order: 5 },
    dinner: { order: 6, ...unlocked },
  };
  read.mockResolvedValue({ ...base, chapters: stops, scrapbook: false });
  const open = jest.fn();
  const view = render(<Journey run={one} owner="user.pair" open={open} back={jest.fn()} />);
  fireEvent.press(await view.findByText('Scrapbook'));
  fireEvent.press(view.getByText('Map'));
  expect(view.getByText(/Map unavailable/)).toBeTruthy();
  read.mockResolvedValue({
    ...base,
    version: 2,
    chapters: { ...stops, dinner: { order: 6, ...revealed } },
    scrapbook: true,
  });
  pull(view);
  await view.findByText('The memories we made');
  expect(view.getAllByRole('button', { name: /^Revisit / })).toHaveLength(6);
  expect(view.getByText('Four keepsakes')).toBeTruthy();
  expect(view.getByText('1 of 5 chapters')).toBeTruthy();
  expect(view.getByText(/Heaven Head Spa/)).toBeTruthy();
  expect(view.getByRole('button', { name: /White Rock Pier.*Activity skipped/ })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: /Revisit Granville/ }));
  expect(open).toHaveBeenCalledWith('granville', true);
  expect(visit).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it.each(['white-rock', 'head-spa', 'granville', 'art-gallery', 'robson', 'dinner'] as const)(
  'omits the adventure note from both versions of the %s scrapbook page',
  async (id) => {
    const chapter = { ...arrived, prompts: huntPrompts, photos: [picture] };
    setChapter(id, chapter);
    const own = render(chapterScreen(id, true));
    await own.findByText('All pages');
    expect(own.queryByText('A note from Jack')).toBeNull();
    expect(own.queryByText(arrived.message)).toBeNull();
    own.unmount();

    read.mockResolvedValue({ ...base, ...partner, chapters: { [id]: chapter } });
    const shared = render(sharedScreen(id));
    await shared.findByText('Shared book · View only');
    expect(shared.queryByText('A note from Jack')).toBeNull();
    expect(shared.queryByText(arrived.message)).toBeNull();
  }
);

it('shows just the saved quiz choices after relaunch and never answers from the scrapbook', async () => {
  const partial = {
    ...arrived,
    activity: 'skipped',
    completion: stamp,
    questions: [{ ...questions[0], explanation: 'On our first walk' }, ...questions.slice(1)],
    responses: { q1: 'b' },
  };
  setChapter('white-rock', partial);
  const first = render(chapterScreen('white-rock', true));
  await first.findByText('Your choice · Second 1');
  first.unmount();
  read.mockResolvedValue({ ...status(partial), revision: 3, now: '2028-04-20T12:00:00Z' });
  const view = render(chapterScreen('white-rock', true));
  await view.findByText('On our first walk');
  expect(view.queryByText(/Completed · .*Vancouver/)).toBeNull();
  expect(view.queryByText('Question 2')).toBeNull();
  expect(view.queryByText('First 1')).toBeNull();
  expect(view.queryByText(/Activity skipped/)).toBeNull();
  expect(visit).not.toHaveBeenCalled();
});

it.each(['head-spa', 'art-gallery', 'dinner'] as const)(
  'keeps %s open for photos later without inventing a reveal',
  async (id) => {
    setChapter(id, {
      location: stamp,
      message: 'A quiet stop',
      photos: [],
      activity: 'skipped',
      completion: stamp,
      bonus: id === 'head-spa',
    });
    const view = render(chapterScreen(id, true));
    await view.findByText('Choose photo');
    expect(view.queryByText('A quiet stop')).toBeNull();
    expect(view.queryByText('A note from Jack')).toBeNull();
    expect(view.queryByText('Play video')).toBeNull();
    expect(view.queryByText('Continue without photo')).toBeNull();
    expect(sign).not.toHaveBeenCalled();
  }
);

it('keeps an unfinished page reachable from the book without exposing locked content', async () => {
  setChapter('art-gallery', { pin: { radiusM: 120 } });
  const view = render(chapterScreen('art-gallery', true));
  await view.findByText('Visit this stop to start a memory.');
  expect(view.queryByText('Take photo')).toBeNull();
  fireEvent.press(view.getByText('Visit chapter'));
  expect(view.getByText('Check arrival')).toBeTruthy();
  expect(visit).not.toHaveBeenCalled();
});

it('shows four saved hunt slots to the organizer without reading drafts or offering edits', async () => {
  read.mockResolvedValue({
    ...base,
    ...partner,
    chapters: {
      granville: {
        ...arrived,
        prompts: huntPrompts,
        responses: { silos: 'manual' },
        activity: 'skipped',
        photos: [{ ...picture, slot: 'silos' }],
      },
    },
  });
  const view = render(sharedScreen('granville'));
  await view.findByLabelText('Find 1');
  expect(view.queryByText('Saved caption')).toBeNull();
  expect(view.getAllByText('No photo')).toHaveLength(3);
  expect(view.queryByText('Skipped')).toBeNull();
  expect(view.queryAllByRole('button', { name: /Add photo|Edit photo/ })).toHaveLength(0);
  expect(view.queryByText('Edit photo')).toBeNull();
  expect(view.queryByText('Visit chapter')).toBeNull();
  expect(restore).not.toHaveBeenCalled();
  expect(encryptedStorage.getItem).not.toHaveBeenCalled();
  expect(visit).not.toHaveBeenCalled();
});

it('rechecks organizer private replay after expiry and clears the shared page on revocation', async () => {
  read.mockResolvedValue({
    ...base,
    ...partner,
    chapters: {
      dinner: {
        ...revealed,
        photos: [picture],
        message: 'Our evening',
        reveal: { ...revealed.reveal, letter: 'For tonight' },
      },
    },
  });
  const view = render(sharedScreen('dinner'));
  expect((await view.findByLabelText('Dinner together')).props.resizeMode).toBe('contain');
  expect(view.getByText('For tonight')).toBeTruthy();
  expect(view.queryByText('Saved caption')).toBeNull();
  expect(view.queryByText('Remove photo')).toBeNull();
  expect(view.queryByLabelText('Photo caption')).toBeNull();
  expect(restore).not.toHaveBeenCalled();
  expect(mockPlayer.play).not.toHaveBeenCalled();
  sign.mockResolvedValueOnce('first-link').mockResolvedValueOnce('renewed-link');
  fireEvent.press(view.getByText('Replay video'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(1));
  act(() => mockEvents.get('statusChange')?.({ status: 'error' }));
  fireEvent.press(await view.findByText('Retry playback'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(2));
  expect(mockPlayer.replaceAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ uri: 'renewed-link', useCaching: false })
  );
  expect(visit).not.toHaveBeenCalled();
  expect([...memory.keys()].some((k) => k.endsWith('.watched'))).toBe(false);
  read.mockRejectedValueOnce(new api.Denied());
  pull(view);
  await view.findByText(/isn’t available/);
  expect(view.queryByText('For tonight')).toBeNull();
  expect(view.queryByText('Saved caption')).toBeNull();
  expect(visit).not.toHaveBeenCalled();
});

it('never lets the live organizer start the adventure or open an unplayed gift', async () => {
  read.mockResolvedValue({ ...base, ...partner, beganAt: null });
  const view = render(sharedScreen('dinner'));
  await view.findByText(/once your partner begins/);
  expect(view.queryByText('Begin our adventure')).toBeNull();
  read.mockResolvedValue({
    ...base,
    ...partner,
    version: 2,
    chapters: { dinner: { ...unlocked, photos: [], canDone: true } },
  });
  pull(view);
  await view.findByText(/hasn’t been opened/);
  expect(view.queryByText('Open my final capsule')).toBeNull();
  expect(view.queryByText('Mark chapter complete')).toBeNull();
  expect(view.queryByText('Choose photo')).toBeNull();
  expect(sign).not.toHaveBeenCalled();
});

it('requires a new removal review if the server version changes', async () => {
  setChapter('dinner', { ...unlocked, photos: [picture] });
  const view = render(chapterScreen('dinner', true));
  fireEvent.press(await view.findByText('Edit photo'));
  fireEvent.press(await view.findByText('Remove photo'));
  setChapter('dinner', { ...unlocked, photos: [{ ...picture, version: 1 }] }, 3);
  pull(view);
  await view.findByText(/Cancel and review the latest version/);
  expect(view.getByText('Remove from scrapbook')).toBeDisabled();
  expect(api.removePhoto).not.toHaveBeenCalled();
});
it('keeps a retried answer on its own question until Next', async () => {
  memory.set(
    'preview.actor.pair.event.one.white-rock.answer',
    JSON.stringify({ question: 'q2', option: 'a' })
  );
  read.mockResolvedValue(status({ ...arrived, responses: { q1: 'a' } }));
  const view = render(chapterScreen('white-rock'));
  await view.findByText('Answer pending');
  read.mockResolvedValue(status({ ...arrived, responses: { q1: 'a', q2: 'a' } }, 3));
  fireEvent.press(view.getByText('Retry answer'));
  await view.findByText('2 of 3 answered');
  expect(view.getByText('Question 2')).toBeTruthy();
  expect(view.queryByText('Question 1')).toBeNull();
  fireEvent.press(view.getByText('Next question'));
  await view.findByText('Question 3');
});

it('keeps the original conflicting quiz question and both choices together', async () => {
  memory.set(
    'preview.actor.pair.event.one.white-rock.answer',
    JSON.stringify({ question: 'q1', option: 'b' })
  );
  read.mockResolvedValue(status({ ...arrived, responses: { q1: 'a', q2: 'b' } }));
  const view = render(chapterScreen('white-rock'));
  await view.findByText('Two different answers');
  expect(view.getByText('First 1')).toBeTruthy();
  expect(view.getByText('Second 1')).toBeTruthy();
  expect(view.queryByText('Second 2')).toBeNull();
  expect(visit).not.toHaveBeenCalled();
});

it('stops an active reveal immediately when Reduce Motion changes', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false);
  const listen = jest.mocked(AccessibilityInfo.addEventListener);
  const timing = jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  } as Animated.CompositeAnimation);
  try {
    setChapter('art-gallery', { ...arrived, ...unlocked });
    const view = render(chapterScreen('art-gallery'));
    fireEvent.press(await view.findByText('View message'));
    await view.findByText(/gentle shake/);
    const open = view.getByRole('button', { name: 'Open gift' });
    setChapter('art-gallery', { ...arrived, ...revealed }, 3);
    fireEvent.press(open);
    await view.findByText('Skip animation');
    const offset = timing.mock.calls[0][0] as Animated.Value;
    const change = jest.spyOn(offset, 'setValue');
    // Jest infers the final AccessibilityInfo overload (announcementFinished).
    const callbacks = listen.mock.calls as unknown as [string, (enabled: boolean) => void][];
    const event = callbacks.find(([name]) => name === 'reduceMotionChanged');
    expect(event).toBeDefined();
    await act(async () => event![1](true));
    expect(change).toHaveBeenCalledWith(0);
    expect(view.queryByText('Skip animation')).toBeNull();
    expect(view.queryByText('Play video')).toBeNull();
    expect(view.getByText('Continue without video')).toBeTruthy();
  } finally {
    timing.mockRestore();
  }
});

it('pauses on each answer, highlights the correct option, then separates the photo and video step', async () => {
  const v = render(chapterScreen('white-rock'));
  await v.findByText('Morning walk');
  expect(v.queryByText('Refresh')).toBeNull();
  expect(v.queryByText('Arrived')).toBeNull();
  const responses: Record<string, string> = {};
  for (const [i, q] of questions.entries()) {
    const n = i + 1;
    const last = n === questions.length;
    const action = last ? 'Continue' : 'Next question';
    await waitFor(() => expect(v.getByText('First ' + n)).toBeEnabled());
    expect(v.getByText(action)).toBeDisabled();
    responses[q.id] = 'a';
    setChapter(
      'white-rock',
      {
        ...arrived,
        questions: questions.map((x) => ({ ...x, correct: 'b', explanation: 'Story ' + x.id })),
        responses: { ...responses },
        activity: last ? 'completed' : 'in_progress',
        ...(last ? { ...unlocked, canDone: true } : {}),
      },
      3 + i
    );
    fireEvent.press(v.getByText('First ' + n));
    await v.findByText('Story ' + q.id);
    expect(v.getByLabelText('Second ' + n + ', Correct answer')).toBeTruthy();
    expect(v.queryByText('Morning walk')).toBeNull();
    expect(v.queryByText('Question ' + (n + 1))).toBeNull();
    expect(v.queryByText('Take photo')).toBeNull();
    expect(v.queryByText('Open video')).toBeNull();
    fireEvent.press(v.getByText(action));
    expect(v.queryByText(q.text)).toBeNull();
    expect(v.queryByText('Story ' + q.id)).toBeNull();
  }
  await v.findByText('Choose photo');
  expect(v.queryByText('Continue without photo')).toBeNull();
  fireEvent.press(v.getByText('View message'));
  expect(v.getByRole('button', { name: 'Open gift' })).toBeTruthy();
  expect(visit).toHaveBeenCalledTimes(3);
});
it('loads an opened clip paused on revisit, waits for eligibility and retries Done on refresh without needing playback', async () => {
  setChapter('white-rock', { ...revealed, canDone: false });
  const v = render(chapterScreen('white-rock'));
  await v.findByText('Continue chapter');
  await waitFor(() => expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1));
  expect(visit).not.toHaveBeenCalled();
  expect(mockPlayer.play).not.toHaveBeenCalled();
  v.unmount();
  setChapter('white-rock', { ...arrived, ...revealed, activity: 'completed', canDone: true }, 4);
  visit.mockRejectedValueOnce(new Error('lost'));
  const again = render(chapterScreen('white-rock'));
  await again.findByText(/Couldn’t save chapter progress/);
  pull(again);
  await waitFor(() => expect(visit).toHaveBeenCalledTimes(2));
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(visit.mock.calls).toEqual([
    [one, 'white-rock', { action: 'done' }],
    [one, 'white-rock', { action: 'done' }],
  ]);
});
it('a participant can open a saved print directly and leave the collage unchanged', async () => {
  setChapter('granville', {
    ...arrived,
    prompts: huntPrompts,
    photos: [{ ...picture, slot: 'silos' }],
  });
  const v = render(chapterScreen('granville', true));
  fireEvent.press(await v.findByRole('button', { name: /Edit photo · Find 1/ }));
  await v.findByText('Choose image');
  expect(v.queryByText('Saved caption')).toBeNull();
  expect(v.queryByText('Replay video')).toBeNull();
  expect(v.queryByText('Back to finds')).toBeNull();
  fireEvent.press(v.getByText('Finds'));
  await v.findByRole('button', { name: /Edit photo · Find 1/ });
  expect(v.queryByText('Marked done')).toBeNull();
  expect(v.queryByText('Mark done with photo')).toBeNull();
  expect(visit).not.toHaveBeenCalled();
});

it('keeps an unfinished quiz reachable after separate completion and video overrides', async () => {
  const back = jest.fn();
  setChapter('white-rock', {
    ...arrived,
    ...revealed,
    completion: { ...stamp, source: 'manual' },
    canDone: false,
    activity: 'in_progress',
    responses: { q1: 'a' },
  });
  const view = render(chapterScreen('white-rock', false, back));
  fireEvent.press(await view.findByText('Continue chapter'));
  expect(back).not.toHaveBeenCalled();
  await waitFor(() => expect(view.getByRole('button', { name: 'Next question' })).toBeEnabled());
  fireEvent.press(await view.findByText('Next question'));
  await view.findByText('Question 2');
  expect(visit).not.toHaveBeenCalled();
});

it('keeps the reveal still after a tap during the accessibility check', async () => {
  let finish!: (value: boolean) => void;
  const setting = jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      finish = resolve;
    })
  );
  const timing = jest.spyOn(Animated, 'timing');
  try {
    setChapter('art-gallery', { ...arrived, ...unlocked });
    const view = render(chapterScreen('art-gallery'));
    fireEvent.press(await view.findByText('View message'));
    const open = view.getByRole('button', { name: 'Open gift' });
    setChapter('art-gallery', { ...arrived, ...revealed }, 3);
    fireEvent.press(open);
    fireEvent(await view.findByText('From Someone special'), 'touchStart');
    expect(setting).toHaveBeenCalled();
    await act(async () => finish(false));
    expect(timing).not.toHaveBeenCalled();
    expect(view.getByText('Continue without video')).toBeTruthy();
  } finally {
    timing.mockRestore();
  }
});

async function wrappedGift(motion = true) {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(!motion);
  setChapter('art-gallery', { ...arrived, ...unlocked, reveal: revealed.reveal });
  const v = render(chapterScreen('art-gallery'));
  fireEvent.press(await v.findByText('View message'));
  if (motion) await v.findByText(/gentle shake/);
  else expect(v.getByText('Tap the gift to open it')).toBeTruthy();
  return v;
}

it('latches shake and tap once, hides metadata and gates each beat on the authorized snapshot', async () => {
  jest.useFakeTimers();
  try {
    let grant!: (r: { version: number }) => void;
    visit.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve;
      })
    );
    const v = await wrappedGift();
    const target = v.getByRole('button', { name: 'Open gift' });
    const shake = mockShake!;
    act(() => {
      shake();
      fireEvent.press(target);
      shake();
    });
    expect(mockShake).toBeUndefined();
    expect(visit).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(2500));
    expect(v.getByText('Opening your message…')).toBeTruthy();
    expect(renderedContent(v)).not.toContain('Someone special');
    expect(sign).not.toHaveBeenCalled();
    setChapter('art-gallery', { ...arrived, ...revealed }, 3);
    await act(async () => grant({ version: 3 }));
    act(() => jest.advanceTimersByTime(550));
    expect(renderedContent(v)).not.toContain('Someone special');
    expect(sign).toHaveBeenCalledTimes(1);
    expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1);
    expect(mockPlayer.play).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    expect(v.getByText('From Someone special')).toBeTruthy();
    expect(v.queryByRole('button', { name: 'Play video' })).toBeNull();
    expect(v.getByText('Skip animation')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(v.getByRole('button', { name: 'Play video' })).toBeEnabled();
    expect(v.getByText('Skip animation')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(v.queryByText('Skip animation')).toBeNull();
    expect(v.getByText('Continue without video')).toBeTruthy();
    expect(sign).toHaveBeenCalledTimes(1);
    expect(mockPlayer.play).not.toHaveBeenCalled();
    expect(visit.mock.calls).toEqual([[one, 'art-gallery', { action: 'open' }]]);
    v.unmount();
  } finally {
    jest.useRealTimers();
  }
});

it('offers an explicit retry after a rejected open and never rearms the sensor on its own', async () => {
  visit.mockRejectedValueOnce(new Error('network'));
  const v = await wrappedGift();
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  const retry = await v.findByRole('button', { name: 'Retry opening gift' });
  expect(mockShake).toBeUndefined();
  expect(renderedContent(v)).not.toContain('Someone special');
  expect(sign).not.toHaveBeenCalled();
  setChapter('art-gallery', { ...arrived, ...revealed }, 3);
  fireEvent.press(retry);
  fireEvent.press(await v.findByText('Skip animation'));
  await v.findByRole('button', { name: 'Play video' });
  expect(visit).toHaveBeenCalledTimes(2);
  expect(mockPlayer.play).not.toHaveBeenCalled();
});
it('refreshes a lost receipt read without posting another Open or leaking a name', async () => {
  const v = await wrappedGift(false);
  read.mockRejectedValueOnce(new Error('reconnect'));
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  const refresh = await v.findByRole('button', { name: 'Refresh message' });
  expect(sign).not.toHaveBeenCalled();
  expect(renderedContent(v)).not.toContain('Someone special');
  setChapter('art-gallery', { ...arrived, ...revealed }, 3);
  fireEvent.press(refresh);
  await v.findByRole('button', { name: 'Play video' });
  expect(visit).toHaveBeenCalledTimes(1);
  expect(mockPlayer.play).not.toHaveBeenCalled();
});
it('discards a late open on Back and denies a subsequent revoked open without revealing the sender', async () => {
  let resolve!: (r: { version: number }) => void;
  visit.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const v = await wrappedGift();
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  fireEvent.press(v.getByText('Back'));
  await act(async () => resolve({ version: 3 }));
  expect(v.getByText('View message')).toBeTruthy();
  expect(mockShake).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  visit.mockRejectedValueOnce(new api.Denied());
  fireEvent.press(v.getByText('View message'));
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  await v.findByText(/isn’t available/);
  expect(renderedContent(v)).not.toContain('Someone special');
  expect(sign).not.toHaveBeenCalled();
});

it('pauses on background, cancels the lift and restores an authorized paused visit', async () => {
  const listeners = jest.mocked(AppState.addEventListener);
  const v = await wrappedGift();
  const state = listeners.mock.calls.find(([kind]) => kind === 'change')![1];
  setChapter('art-gallery', { ...arrived, ...revealed }, 3);
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  await v.findByText('Skip animation');
  act(() => state('background'));
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(renderedContent(v)).not.toContain('Someone special');
  expect(mockShake).toBeUndefined();
  act(() => state('active'));
  await v.findByRole('button', { name: 'Play video' });
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(mockPlayer.play).not.toHaveBeenCalled();
  expect(visit).toHaveBeenCalledTimes(1);
  act(() => state('background'));
  expect(mockPlayer.pause).toHaveBeenCalled();
  expect(mockEvents.has('playToEnd')).toBe(false);
});

it('resumes an interrupted stream, ignores non-end events, keeps Replay and continues only on request', async () => {
  const v = await wrappedGift(false);
  setChapter('art-gallery', { ...arrived, ...revealed }, 3);
  fireEvent.press(v.getByRole('button', { name: 'Open gift' }));
  const play = await v.findByRole('button', { name: 'Play video' });
  act(() => mockEvents.get('playToEnd')!(undefined));
  expect(v.queryByText('Continue chapter')).toBeNull();
  fireEvent.press(play);
  act(() => {
    mockEvents.get('timeUpdate')!({ currentTime: 18 });
    mockEvents.get('statusChange')!({ status: 'loading' });
    mockEvents.get('statusChange')!({ status: 'error' });
  });
  expect(v.queryByText('Continue chapter')).toBeNull();
  expect(v.getByText('Continue without video')).toBeTruthy();
  fireEvent.press(v.getByText('Retry playback'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(2));
  expect(mockPlayer.currentTime).toBe(18);
  expect(sign).toHaveBeenCalledTimes(2);
  act(() => mockVideo.onFullscreenEnter());
  const finish = mockEvents.get('playToEnd')!;
  act(() => {
    finish(undefined);
    finish(undefined);
  });
  expect(mockVideo.nativeControls).toBe(true);
  expect(v.queryByRole('button', { name: 'Replay video' })).toBeNull();
  act(() => mockVideo.onFullscreenExit());
  expect(v.getAllByText('Continue chapter')).toHaveLength(1);
  fireEvent.press(v.getByRole('button', { name: 'Replay video' }));
  expect(mockPlayer.replay).toHaveBeenCalledTimes(1);
  fireEvent.press(v.getByText('Continue chapter'));
  await v.findByText('Continue without photo');
  expect(visit).toHaveBeenCalledTimes(1);
  expect(mockEvents.has('playToEnd')).toBe(false);
});
it('keeps a first scrapbook visit immediate, paused and reversible', async () => {
  setChapter('art-gallery', { ...arrived, ...unlocked });
  const v = render(chapterScreen('art-gallery', true));
  const button = await v.findByText('Open video');
  setChapter('art-gallery', { ...arrived, ...revealed }, 3);
  fireEvent.press(button);
  await v.findByText('From Someone special');
  await waitFor(() => expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1));
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(mockPlayer.play).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(v.getByText('Back to scrapbook')));
  expect(v.getByText('All pages')).toBeTruthy();
  expect(visit).toHaveBeenCalledTimes(1);
});

const dinnerMessage = {
  ...revealed.reveal,
  sender: 'Jack',
  letter: 'One quiet moment.\nA page to keep.\nWith love.',
};
const dinnerOpened = { ...revealed, photos: [], reveal: dinnerMessage };
async function dinnerInvitation(reduced = false) {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(reduced);
  setChapter('dinner', {
    ...unlocked,
    photos: [],
    reveal: dinnerMessage,
    video: { ...stamp, source: 'finale_override' },
  });
  const v = render(chapterScreen('dinner'));
  await v.findByText('Open my final capsule');
  await act(async () => {
    fireEvent(v.getByTestId('dinner-invitation'), 'layout', {
      nativeEvent: { layout: { width: 345, height: 600, x: 0, y: 0 } },
    });
  });
  fireEvent(v.getByTestId('dinner-envelope', { includeHiddenElements: true }), 'layout', {
    nativeEvent: { layout: { width: 193, height: 120, x: 76, y: 77 } },
  });
  return v;
}
function measureLetter(v: ReturnType<typeof render>, height = 462) {
  fireEvent(v.getByTestId('dinner-paper', { includeHiddenElements: true }), 'layout', {
    nativeEvent: { layout: { width: 345, height, x: 0, y: 67 } },
  });
}

it('shares one dinner open across the envelope and CTA, measures only a confirmed letter and never plays on animation completion', async () => {
  jest.useFakeTimers();
  try {
    const v = await dinnerInvitation();
    let grant!: (r: { version: number }) => void;
    visit.mockReturnValueOnce(
      new Promise((resolve) => {
        grant = resolve;
      })
    );
    const cta = v.getByText('Open my final capsule');
    const envelope = v.getByTestId('dinner-envelope', { includeHiddenElements: true });
    act(() => {
      fireEvent.press(envelope);
      fireEvent.press(cta);
      fireEvent.press(envelope);
    });
    expect(visit.mock.calls).toEqual([[one, 'dinner', { action: 'open' }]]);
    act(() => jest.advanceTimersByTime(3100));
    expect(renderedContent(v)).not.toMatch(/One quiet moment|From Jack/);
    expect(v.getByText('Dinner together')).toBeTruthy();
    expect(v.queryByText('Skip animation')).toBeNull();
    setChapter('dinner', dinnerOpened, 3);
    await act(async () => grant({ version: 3 }));
    measureLetter(v);
    act(() => jest.advanceTimersByTime(1550));
    expect(v.getByText('Skip animation')).toBeTruthy();
    expect(v.queryByText('Play video')).toBeNull();
    expect(v.queryByText('One quiet moment.')).toBeNull();
    act(() => jest.advanceTimersByTime(1250));
    expect(v.getByText('From Jack')).toBeTruthy();
    expect(v.getByText('A page to keep.')).toBeTruthy();
    expect(v.getByText('With love.')).toBeTruthy();
    expect(v.getByText('Play video')).toBeEnabled();
    expect(v.queryByText('Skip animation')).toBeNull();
    expect(visit).toHaveBeenCalledTimes(1);
    expect(sign).not.toHaveBeenCalled();
    expect(mockPlayer.play).not.toHaveBeenCalled();
    v.unmount();
  } finally {
    jest.useRealTimers();
  }
});

it.each(['skip', 'background', 'reduce', 'still'] as const)(
  'settles dinner on %s without replaying the fold or signing the video',
  async (mode) => {
    jest.useFakeTimers();
    try {
      const v = await dinnerInvitation(mode === 'still');
      setChapter('dinner', dinnerOpened, 3);
      await act(async () => fireEvent.press(v.getByText('Open my final capsule')));
      if (mode !== 'still') {
        measureLetter(v, 2000);
        act(() => jest.advanceTimersByTime(1690));
        const skip = v.getByText('Skip animation');
        if (mode === 'skip') fireEvent.press(skip);
        if (mode === 'background') {
          const change = jest
            .mocked(AppState.addEventListener)
            .mock.calls.find(([kind]) => kind === 'change')![1];
          act(() => change('background'));
          expect(renderedContent(v)).not.toContain('One quiet moment.');
          act(() => change('active'));
          await act(async () => jest.advanceTimersByTime(0));
        }
        if (mode === 'reduce') {
          const callbacks = jest.mocked(AccessibilityInfo.addEventListener).mock
            .calls as unknown as [string, (setting: boolean) => void][];
          act(() => callbacks.find(([event]) => event === 'reduceMotionChanged')![1](true));
        }
      }
      expect(v.getByText('One quiet moment.')).toBeVisible();
      expect(v.getByText('Play video')).toBeEnabled();
      expect(v.queryByText('Skip animation')).toBeNull();
      act(() => jest.advanceTimersByTime(3100));
      expect(visit).toHaveBeenCalledTimes(1);
      expect(sign).not.toHaveBeenCalled();
      expect(mockPlayer.play).not.toHaveBeenCalled();
      v.unmount();
    } finally {
      jest.useRealTimers();
    }
  }
);
it('keeps the dinner photo action and an explicit retry on failure, then reconciles a failed read without opening twice', async () => {
  const v = await dinnerInvitation(true);
  visit.mockRejectedValueOnce(new Error('failed'));
  fireEvent.press(v.getByText('Open my final capsule'));
  const retry = await v.findByText('Retry opening capsule');
  expect(v.getByText('Dinner together')).toBeTruthy();
  expect(renderedContent(v)).not.toContain('One quiet moment.');
  read.mockRejectedValueOnce(new Error('refresh failed'));
  fireEvent.press(retry);
  const refresh = await v.findByText('Refresh final capsule');
  expect(renderedContent(v)).not.toContain('One quiet moment.');
  setChapter('dinner', dinnerOpened, 3);
  fireEvent.press(refresh);
  await v.findByText('A page to keep.');
  expect(visit).toHaveBeenCalledTimes(2);
  expect(sign).not.toHaveBeenCalled();
});
it('leaves an in-flight dinner opening for the photo page and discards the late response', async () => {
  const v = await dinnerInvitation();
  let grant!: (r: { version: number }) => void;
  visit.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    })
  );
  fireEvent.press(v.getByText('Open my final capsule'));
  fireEvent.press(v.getByText('Dinner together'));
  await act(async () => grant({ version: 3 }));
  expect(v.getByText('All pages')).toBeTruthy();
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
});
it('checks dinner at the exact boundary after location denial with no earlier stops', async () => {
  jest.useFakeTimers();
  try {
    const before = {
      ...base,
      now: '2026-12-21T03:14:59Z',
      nextBoundary: '2026-12-21T03:15:00Z',
      gpsBypass: true,
      chapters: { dinner: { pin: { radiusM: 150 } } },
    };
    read.mockResolvedValue(before);
    visit.mockRejectedValueOnce(new api.LocationError('GPS denied'));
    const v = render(chapterScreen('dinner'));
    await act(async () => jest.advanceTimersByTime(0));
    await act(async () => fireEvent.press(v.getByText('Check arrival')));
    expect(v.getByText('GPS denied')).toBeTruthy();
    expect(v.queryByTestId('dinner-envelope')).toBeNull();
    expect(visit).toHaveBeenCalledWith(one, 'dinner', { action: 'arrive', radius: 150 });
    setChapter('dinner', { ...unlocked, video: { ...stamp, source: 'time' } });
    await act(async () => jest.advanceTimersByTime(1000));
    expect(v.getByText('Open my final capsule')).toBeEnabled();
    expect(visit).toHaveBeenCalledTimes(1);
    v.unmount();
  } finally {
    jest.useRealTimers();
  }
});
it.each([1, 60])('keeps every native line of a %i-line dinner letter on revisit', async (n) => {
  const lines = Array.from({ length: n }, (_, i) => 'Line ' + (i + 1));
  setChapter('dinner', { ...dinnerOpened, reveal: { ...dinnerMessage, letter: lines.join('\n') } });
  const v = render(chapterScreen('dinner'));
  await v.findByText(lines[n - 1]);
  expect(v.getAllByText(/^Line /)).toHaveLength(n);
  expect(v.getByText('Play video')).toBeEnabled();
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(visit).not.toHaveBeenCalled();
});

it('settles on the authorized text if measurement never arrives, with video still paused', async () => {
  jest.useFakeTimers();
  try {
    const v = await dinnerInvitation();
    setChapter('dinner', dinnerOpened, 3);
    await act(async () => fireEvent.press(v.getByText('Open my final capsule')));
    act(() => jest.advanceTimersByTime(500));
    expect(v.getByText('One quiet moment.')).toBeVisible();
    expect(v.getByText('Play video')).toBeVisible();
    expect(sign).not.toHaveBeenCalled();
    v.unmount();
  } finally {
    jest.useRealTimers();
  }
});
it('keeps a granted video playable when the response has no letter', async () => {
  const v = await dinnerInvitation();
  setChapter('dinner', revealed, 3);
  fireEvent.press(v.getByText('Open my final capsule'));
  expect(await v.findByText('Play video')).toBeVisible();
  expect(v.queryByText('Skip animation')).toBeNull();
  expect(sign).not.toHaveBeenCalled();
});
it('removes the invitation and all private text on dinner access revocation', async () => {
  const v = await dinnerInvitation();
  visit.mockRejectedValueOnce(new api.Denied());
  fireEvent.press(v.getByText('Open my final capsule'));
  await v.findByText(/isn’t available/);
  expect(renderedContent(v)).not.toMatch(
    /From Jack|One quiet moment|Open my final capsule|Play video/
  );
  expect(sign).not.toHaveBeenCalled();
});
