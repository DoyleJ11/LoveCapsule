import { act, renderHook, waitFor } from '@testing-library/react-native';
import { usePreviewAccess } from '../access';
import { discover } from '../api';

let mockActor: string | null = 'user';
let mockPair: string | null = 'pair';
jest.mock('../../../providers/AuthProvider', () => ({
  useAuth: () => ({ user: mockActor ? { id: mockActor } : null }),
}));
jest.mock('../../../providers/CoupleProvider', () => ({
  useCouple: () => ({ couple: mockPair ? { id: mockPair } : null }),
}));
jest.mock('../api', () => ({ discover: jest.fn() }));

it('hides preview immediately on account change, unpair and sign-out, ignoring delayed discovery', async () => {
  let resolve!: (ids: string[]) => void;
  (discover as jest.Mock)
    .mockResolvedValueOnce(['first'])
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    )
    .mockResolvedValueOnce(['second']);
  const { result, rerender } = renderHook(() => usePreviewAccess());
  await waitFor(() => expect(result.current?.runs).toEqual(['first']));
  mockActor = 'other';
  rerender({});
  expect(result.current).toBeNull();
  mockPair = null;
  rerender({});
  await act(async () => resolve(['stale']));
  expect(result.current).toBeNull();
  mockPair = 'new';
  rerender({});
  await waitFor(() => expect(result.current?.runs).toEqual(['second']));
  mockActor = null;
  rerender({});
  expect(result.current).toBeNull();
  expect(discover).toHaveBeenCalledTimes(3);
});
