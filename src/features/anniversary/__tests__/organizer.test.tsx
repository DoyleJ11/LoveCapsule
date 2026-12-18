import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, RefreshControl } from 'react-native';
import { Organizer } from '../Organizer';
import { dashboard, Denied, recover } from '../api';
import { encryptedStorage } from '../../../lib/secure-storage';

jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'intent' }));
jest.mock('expo-file-system', () => ({
  Directory: class {
    create() {}
  },
  Paths: { document: 'private' },
}));
jest.mock('../api', () => ({
  ...jest.requireActual('../api'),
  dashboard: jest.fn(),
  recover: jest.fn(),
}));
jest.mock('../../../lib/secure-storage', () => ({
  encryptedStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));

const live = { run: 'live-id', mode: 'live', organizer: true } as const;
const preview = { run: 'preview-id', mode: 'preview', organizer: true } as const;
const summary = {
  order: 1,
  location: false,
  activity: 'not_started',
  video: false,
  completion: false,
  opened: false,
  pending: 2,
  mediaReady: true,
};
const base = {
  ...live,
  available: true,
  event: 'event',
  participant: 'Test partner',
  version: 4,
  revision: 1,
  chapters: {
    'white-rock': summary,
    'head-spa': { ...summary, order: 2, mediaReady: null },
    dinner: { ...summary, order: 6 },
  },
  recent: [],
};
const read = dashboard as jest.Mock,
  send = recover as jest.Mock;
const onReset = jest.fn();
const memory = new Map<string, string>();
const viewFor = (run: typeof live | typeof preview = live) =>
  render(<Organizer run={run} owner="actor.pair" onReset={onReset} />);
beforeEach(() => {
  jest.clearAllMocks();
  memory.clear();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  (encryptedStorage.getItem as jest.Mock).mockImplementation(async (k) => memory.get(k) ?? null);
  (encryptedStorage.setItem as jest.Mock).mockImplementation(async (k, v) => memory.set(k, v));
  (encryptedStorage.removeItem as jest.Mock).mockImplementation(async (k) => memory.delete(k));
  read.mockResolvedValue(base);
  send.mockResolvedValue({ version: 5, changes: {} });
});

it('shows only explicit date recovery while locked and clears all controls after revocation', async () => {
  read.mockResolvedValue({ ...base, available: false });
  const view = viewFor();
  await view.findByRole('button', { name: 'Enable anniversary now', disabled: false });
  expect(view.queryByText('Unlock finale')).toBeNull();
  expect(view.queryByText('Reset preview')).toBeNull();
  fireEvent.press(view.getByText('Enable anniversary now'));
  expect(send).not.toHaveBeenCalled();
  read.mockRejectedValueOnce(new Denied());
  fireEvent.press(view.getByText('Confirm · Enable anniversary now'));
  await view.findByText(/Access is no longer available/);
  expect(send).toHaveBeenCalledWith(live, {
    action: 'enable_now',
    confirm: true,
    request: 'intent',
  });
  expect(view.queryByText(/Test partner/)).toBeNull();
});

it('confirms dinner arrival explicitly even for a multi-axis repair', async () => {
  const view = viewFor();
  fireEvent.press(
    await view.findByRole('button', { name: 'Manage The Mackenzie Room', disabled: false })
  );
  fireEvent.press(view.getByText('Repair progress'));
  fireEvent.press(view.getAllByText('Unlock location').at(-1)!);
  fireEvent.press(view.getAllByText('Complete activity without photo').at(-1)!);
  fireEvent.press(view.getAllByText('Skip activity').at(-1)!);
  fireEvent.press(view.getByText('Review repair'));
  expect(send).not.toHaveBeenCalled();
  expect(view.getByText(/accepted manual dinner arrival/)).toBeTruthy();
  fireEvent.press(view.getByText('Confirm dinner arrival'));
  await view.findByText('Confirmed at version 5');
  expect(send).toHaveBeenCalledWith(live, {
    action: 'repair',
    chapter: 'dinner',
    repair: ['location', 'skip'],
    request: 'intent',
    confirm: true,
  });
});

it('shows emergency scope, cancellation and no live reset or spa reveal', async () => {
  const view = viewFor();
  fireEvent.press(
    await view.findByRole('button', { name: 'Manage Heaven Head Spa', disabled: false })
  );
  expect(view.queryByText('Reveal video')).toBeNull();
  expect(view.queryByText('Reset preview')).toBeNull();
  fireEvent.press(view.getByText('Back'));
  fireEvent.press(view.getByText('Session controls'));
  fireEvent.press(view.getByText('Unlock all adventure videos'));
  expect(view.getByText(/including the finale/)).toBeTruthy();
  fireEvent.press(view.getByText('Cancel'));
  expect(send).not.toHaveBeenCalled();
  expect(view.getByText('6 pending photo uploads')).toBeTruthy();
});

it('restores the exact unconfirmed request after relaunch, reports a receipt only after success', async () => {
  send.mockRejectedValueOnce(new Error('lost'));
  const view = viewFor();
  fireEvent.press(
    await view.findByRole('button', { name: 'Manage White Rock Pier', disabled: false })
  );
  fireEvent.press(view.getByText('Skip activity'));
  fireEvent.press(view.getByText('Confirm · Skip activity'));
  await view.findByText(/confirmation is still pending/);
  expect(view.queryByText(/Confirmed at/)).toBeNull();
  expect(memory.has('live.actor.pair.event.live-id.controls.recovery')).toBe(true);
  view.unmount();
  const next = viewFor();
  fireEvent.press(await next.findByText('Retry unconfirmed action'));
  await next.findByText('Confirmed at version 5');
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(memory.size).toBe(0);
});

it('resets only the selected rehearsal and requires a new server-issued run', async () => {
  read.mockResolvedValue({ ...base, ...preview });
  send.mockResolvedValue({ version: 5, changes: { newPreview: 'new' } });
  const view = viewFor(preview);
  fireEvent.press(await view.findByRole('button', { name: 'Reset preview', disabled: false }));
  expect(view.getByText(/Live progress is unchanged/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Confirm · Reset preview'));
  await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(preview, {
    action: 'reset_preview',
    confirm: true,
    request: 'intent',
  });
});

it('invalidates review on a new dashboard version and does not send stale recovery', async () => {
  const view = viewFor();
  fireEvent.press(
    await view.findByRole('button', { name: 'Manage White Rock Pier', disabled: false })
  );
  fireEvent.press(view.getByText('Skip activity'));
  read.mockResolvedValue({ ...base, version: base.version + 1 });
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('Progress changed');
  expect(view.queryByText('Confirm · Skip activity')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('Review latest progress'));
  expect(view.getByRole('button', { name: 'Manage White Rock Pier' })).toBeTruthy();
});
