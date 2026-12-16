import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, View } from 'react-native';
import { WhiteRock } from '../WhiteRock';
import * as api from '../api';
import { capture, restore, sendPhoto } from '../photo';
import { encryptedStorage } from '../../../lib/secure-storage';
jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'new-id') }));
jest.mock('expo-video', () => ({ useVideoPlayer: () => mockPlayer, VideoView: () => null }));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  read: jest.fn(),
  visit: jest.fn(),
  recover: jest.fn(),
  sign: jest.fn(),
}));
jest.mock('../photo', () => ({ capture: jest.fn(), restore: jest.fn(), sendPhoto: jest.fn() }));
jest.mock('../../../lib/secure-storage', () => ({
  encryptedStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
const mockPlayer = {
  addListener: () => ({ remove: jest.fn() }),
  play: jest.fn(),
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
const screen = (run = 'one') => (
  <View>
    <WhiteRock key={run} owner="actor.pair" run={run} />
  </View>
);
const local = { request: 'op', file: { uri: 'file:///draft.jpg', delete: jest.fn() } };
beforeEach(() => {
  jest.clearAllMocks();
  memory.clear();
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
    .mockResolvedValueOnce(status({ pin: { radiusM: 150 } }));
  const view = render(screen());
  await view.findByText(/isn’t available/);
  expect(view.queryByText(/Pier/)).toBeNull();
  fireEvent.press(view.getByText('Refresh'));
  fireEvent.press(await view.findByText('Begin'));
  fireEvent.press(await view.findByText('Visit White Rock'));
  expect(visit).toHaveBeenCalledTimes(1);
  expect(view.queryByText('Question 1')).toBeNull();
  fireEvent.press(view.getByText('Check arrival'));
  await view.findByText('Question 1');
  expect(visit).toHaveBeenLastCalledWith('one', { action: 'arrive', radius: 150 });
  expect(sign).not.toHaveBeenCalled();
});
it('restores an unsent choice after remount, shows the explanation only after receipt and resumes', async () => {
  visit.mockRejectedValueOnce(new Error());
  const view = render(screen());
  fireEvent.press(await view.findByText('Visit White Rock'));
  await waitFor(() => expect(view.getByText('First 1')).toBeEnabled());
  fireEvent.press(view.getByText('First 1'));
  await view.findByText(/confirmation is still pending/);
  expect(memory.has('preview.actor.pair.event.one.white-rock.answer')).toBe(true);
  expect(view.queryByText('Remember this?')).toBeNull();
  view.unmount();
  const next = render(screen());
  fireEvent.press(await next.findByText('Visit White Rock'));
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
  expect(next.getByText('Question 2')).toBeTruthy();
  expect(visit.mock.calls[0]).toEqual(visit.mock.calls[1]);
  expect(memory.size).toBe(0);
});
it('keeps remote reveal separate from arrival, opening, playback and Done. Retry renews without reopening', async () => {
  read.mockResolvedValue(status({ ...unlocked, pin: { radiusM: 50 }, reveal: revealed.reveal }));
  const view = render(screen());
  fireEvent.press(await view.findByText('Visit White Rock'));
  expect(view.getByText('Check arrival')).toBeTruthy();
  expect(JSON.stringify(view.toJSON())).not.toContain('Someone special');
  expect(view.queryByText('Done')).toBeNull();
  read.mockResolvedValue(status({ ...revealed, pin: { radiusM: 50 } }, 3));
  fireEvent.press(view.getByText('Open video'));
  await view.findByText('From Someone special');
  expect(sign).not.toHaveBeenCalled();
  sign.mockRejectedValueOnce(new Error()).mockResolvedValueOnce('renewed');
  fireEvent.press(view.getByText('Play video'));
  fireEvent.press(await view.findByText('Retry playback'));
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalledTimes(1));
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
  fireEvent.press(await view.findByText('Visit White Rock'));
  fireEvent.press(await view.findByText('Take photo'));
  await view.findByText(/Couldn’t confirm this upload/);
  expect(local.file.delete).not.toHaveBeenCalled();
  (restore as jest.Mock).mockReturnValue(local);
  fireEvent.press(view.getByText('Continue without photo'));
  expect(view.getByText('Add or retry photo')).toBeTruthy();
  read.mockResolvedValue(status({ ...done, ...revealed }, 3));
  fireEvent.press(view.getByText('Open video'));
  await view.findByText('Play video');
  read.mockResolvedValue(status({ ...done, ...revealed, completion: stamp, canDone: false }, 4));
  fireEvent.press(view.getByText('Done'));
  await view.findByText('Our scrapbook');
  expect(view.getByText(/Completed ·/)).toBeTruthy();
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
  fireEvent.press(view.getByText('Refresh'));
  await waitFor(() => expect(local.file.delete).toHaveBeenCalledTimes(1));
  expect(view.getByDisplayValue('Pier')).toBeTruthy();
  expect(view.queryByText('Retry upload')).toBeNull();
});
it('reuses the same organizer intent after a lost reply and never reports confirmation early', async () => {
  const recover = api.recover as jest.Mock;
  recover.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ version: 4 });
  const view = render(screen());
  fireEvent.press(await view.findByText('Preview controls'));
  await waitFor(() => expect(view.getByText('Skip the quiz')).toBeEnabled());
  fireEvent.press(view.getByText('Skip the quiz'));
  await view.findByText(/confirmation is still pending/);
  expect(view.queryByText(/Confirmed at/)).toBeNull();
  read.mockResolvedValue(status({ ...arrived, activity: 'skipped', ...unlocked }, 4));
  fireEvent.press(view.getByText('Retry · Skip the quiz'));
  await view.findByText('Confirmed at version 4');
  expect(recover.mock.calls).toEqual([
    ['one', 'skip', 'new-id'],
    ['one', 'skip', 'new-id'],
  ]);
});
it('rejects older snapshots, removes content on denial and ignores late results across runs', async () => {
  let resolve!: (value: unknown) => void;
  read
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
  await act(async () => {
    fireEvent.press(view.getByText('Refresh'));
  });
  expect(view.getByText('From Someone special')).toBeTruthy();
  fireEvent.press(view.getByText('Refresh'));
  await view.findByText(/isn’t available/);
  expect(view.queryByText('Morning walk')).toBeNull();
  fireEvent.press(view.getByText('Refresh'));
  view.rerender(screen('two'));
  await view.findByText('New preview');
  await act(async () => resolve(status({ ...arrived, ...revealed }, 10)));
  expect(view.getByText('New preview')).toBeTruthy();
});
