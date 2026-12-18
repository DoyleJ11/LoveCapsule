import { AppState } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useAdventureAccess } from '../access';
import { release } from '../time';
import { discover } from '../api';

const mockOverview = {};
let mockNow = 0;
const mockClock = () => mockNow;
let mockActor: string | null = 'user';
let mockPair: string | null = 'pair';
jest.mock('../../../providers/AuthProvider', () => ({
  useAuth: () => ({ user: mockActor ? { id: mockActor } : null }),
}));
jest.mock('../../../providers/CoupleProvider', () => ({
  useCouple: () => ({
    serverNow: mockClock,
    overview: mockNow ? mockOverview : null,
    couple: mockPair ? { id: mockPair } : null,
  }),
}));
jest.mock('../api', () => ({ discover: jest.fn(), Denied: class extends Error {} }));
beforeEach(() => {
  mockNow = 0;
  mockActor = 'user';
  mockPair = 'pair';
  (discover as jest.Mock).mockReset();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
});

it('hides preview immediately on account change, unpair and sign-out, ignoring delayed discovery', async () => {
  let resolve!: (ids: string[]) => void;
  (discover as jest.Mock)
    .mockResolvedValueOnce([{ run: 'first', mode: 'preview', organizer: true }])
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    )
    .mockResolvedValueOnce([{ run: 'second', mode: 'live', organizer: false }]);
  const { result, rerender } = renderHook(() => useAdventureAccess());
  await waitFor(() =>
    expect(result.current.entry?.runs).toEqual([{ run: 'first', mode: 'preview', organizer: true }])
  );
  mockActor = 'other';
  rerender({});
  expect(result.current.entry).toBeNull();
  mockPair = null;
  rerender({});
  expect((discover as jest.Mock).mock.calls[1][0].aborted).toBe(true);
  await act(async () => resolve(['stale']));
  expect(result.current.entry).toBeNull();
  mockPair = 'new';
  rerender({});
  await waitFor(() =>
    expect(result.current.entry?.runs).toEqual([{ run: 'second', mode: 'live', organizer: false }])
  );
  mockActor = null;
  rerender({});
  expect(result.current.entry).toBeNull();
  expect(discover).toHaveBeenCalledTimes(3);
});

it('does not expose a participant run until discovery succeeds at the server deadline', async () => {
  jest.useFakeTimers();
  try {
    mockNow = release - 1000;
    jest.setSystemTime(new Date('2040-01-01'));
    const granted = { run: 'issued', mode: 'live', organizer: false };
    (discover as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([granted]);
    const hook = renderHook(() => useAdventureAccess());
    await act(async () => {
      jest.advanceTimersByTime(999);
    });
    expect(hook.result.current.entry).toBeNull();
    expect(discover).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(hook.result.current.entry?.runs).toEqual([granted]);
    hook.unmount();
  } finally {
    jest.useRealTimers();
  }
});

it('keeps discovery failures neutral, allows retry and clears a revoked capability', async () => {
  const { Denied } = jest.requireMock('../api');
  (discover as jest.Mock)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([{ run: 'live', mode: 'live', organizer: true }])
    .mockRejectedValueOnce(new Denied());
  const { result } = renderHook(() => useAdventureAccess());
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.entry).toBeNull();
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.entry?.runs[0].organizer).toBe(true);
  await act(async () => {
    await result.current.refresh();
  });
  expect(result.current.entry).toBeNull();
});
