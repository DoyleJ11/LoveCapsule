import * as Location from 'expo-location';
import { supabase } from '../../../lib/supabase';
import { Conflict, Denied, discover, read, visit, recover, upload, sign, editPhoto } from '../api';

jest.mock('expo-location', () => ({
  Accuracy: { High: 6 },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
const rpc = supabase.rpc as jest.Mock;
const invoke = jest.fn();
Object.assign(supabase, { functions: { invoke } });
const scope = { p_run: 'run', p_mode: 'preview' };
const result = (data: unknown) => ({ data, error: null });
const draft = { request: 'op', replaces: 'prior', version: 3 };
const bytes = new Uint8Array([255, 216, 255, 217]).buffer;
const oldUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;

beforeEach(() => {
  jest.resetAllMocks();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.invalid';
});
afterAll(() => {
  if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  else process.env.EXPO_PUBLIC_SUPABASE_URL = oldUrl;
});
it('discovers only authorized previews and never accepts live, locked or mismatched status', async () => {
  const row = { run: 'run', mode: 'preview', organizer: true };
  const excluded = [
    { ...row, mode: 'live' },
    { ...row, organizer: false },
  ];
  rpc.mockResolvedValueOnce(result([...excluded, row]));
  expect(await discover()).toEqual(['run']);
  for (const status of [...excluded, { ...row, run: 'other' }, { ...row, available: false }]) {
    rpc.mockResolvedValueOnce(result({ available: true, ...status }));
    await expect(read('run')).rejects.toBeInstanceOf(Denied);
  }
  rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  await expect(read('run')).rejects.toBeInstanceOf(Denied);
  expect(invoke).not.toHaveBeenCalled();
});
it('checks one selected arrival, refuses bad fixes, and skips permission when GPS is bypassed', async () => {
  const permission = Location.requestForegroundPermissionsAsync as jest.Mock;
  const fix = Location.getCurrentPositionAsync as jest.Mock;
  const arrive = () => visit('run', { action: 'arrive', radius: 50 });
  permission.mockResolvedValueOnce({ granted: false }).mockResolvedValue({ granted: true });
  await expect(arrive()).rejects.toThrow();
  expect(fix).not.toHaveBeenCalled();
  const point = { latitude: 1, longitude: 2, accuracy: 10 };
  for (const [coords, timestamp] of [
    [{ ...point, accuracy: 55 }, Date.now()],
    [{ ...point, latitude: NaN }, Date.now()],
    [point, Date.now() - 121000],
  ]) {
    fix.mockResolvedValueOnce({ coords, timestamp });
    await expect(arrive()).rejects.toThrow();
  }
  expect(rpc).not.toHaveBeenCalled();
  const timestamp = Date.now();
  fix.mockResolvedValueOnce({ coords: point, timestamp });
  rpc.mockResolvedValue(result({ version: 1 }));
  await arrive();
  expect(rpc).toHaveBeenCalledWith('adventure_visit', {
    ...scope,
    p_chapter: 'white-rock',
    p_action: 'arrive',
    p_sample: { lat: 1, lng: 2, accuracy: 10, capturedAt: new Date(timestamp).toISOString() },
  });
  permission.mockClear();
  await visit('run', { action: 'arrive' });
  expect(permission).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenLastCalledWith('adventure_visit', {
    ...scope,
    p_chapter: 'white-rock',
    p_action: 'arrive',
  });
});
it.each(['location', 'skip', 'reveal'] as const)(
  'sends %s only to White Rock in the preview',
  async (action) => {
    rpc.mockResolvedValue(result({ version: 5, changes: {} }));
    await recover('run', action, 'intent');
    expect(rpc).toHaveBeenCalledWith('adventure_override', {
      ...scope,
      p_action: action,
      p_request: 'intent',
      p_reason: 'rehearsal',
      p_chapter: 'white-rock',
    });
  }
);
it('sends raw JPEG bytes once and recovers a lost commit via repeat prepare', async () => {
  const receipt = { id: 'asset', version: 6, status: 'current' };
  rpc
    .mockResolvedValueOnce(result({ ...receipt, status: 'pending' }))
    .mockResolvedValueOnce(result(receipt));
  invoke.mockRejectedValueOnce(new Error('disconnected'));
  await expect(upload('run', draft, bytes, 'digest')).rejects.toThrow();
  await expect(upload('run', draft, bytes, 'digest')).resolves.toEqual(receipt);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc).toHaveBeenCalledWith('adventure_prepare_photo', {
    ...scope,
    p_request: 'op',
    p_slot: 'memory',
    p_chapter: 'white-rock',
    p_bytes: 4,
    p_sha256: 'digest',
    p_replaces: 'prior',
    p_base_version: 3,
  });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith(
    'adventure-media?mode=preview&run=run&id=asset',
    expect.objectContaining({
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: bytes,
    })
  );
});
it('does not accept business errors, a mismatched receipt, expiry or a stale replacement', async () => {
  rpc.mockResolvedValue(result({ id: 'a', status: 'pending' }));
  for (const response of [{ error: 'unavailable' }, { id: 'b', version: 1, committedAt: 'now' }]) {
    invoke.mockResolvedValueOnce(result(response));
    await expect(upload('run', draft, bytes, 'digest')).rejects.toThrow();
  }
  rpc
    .mockResolvedValueOnce(result({ id: 'a', status: 'expired' }))
    .mockResolvedValueOnce({ error: { code: '40001' } });
  await expect(upload('run', draft, bytes, 'digest')).rejects.toBeInstanceOf(Conflict);
  await expect(upload('run', draft, bytes, 'digest')).rejects.toBeInstanceOf(Conflict);
  expect(invoke).toHaveBeenCalledTimes(2);
});
it('checks version and exact photo for caption edits and removal', async () => {
  rpc.mockResolvedValue(result({ version: 2 }));
  const photo = {
    id: 'prior',
    version: 3,
    status: 'current' as const,
    slot: 'memory',
    request: 'op',
    caption: '',
    committedAt: 'now',
  };
  for (const value of ['caption', null]) {
    await editPhoto('run', photo, value);
    expect(rpc).toHaveBeenLastCalledWith('adventure_edit_photo', {
      ...scope,
      p_id: 'prior',
      p_version: 3,
      p_caption: value,
      p_remove: value === null,
    });
  }
});
it('renews only from the authorized endpoint and rejects unrelated origins or overlong grants', async () => {
  const valid = { url: 'https://example.invalid/fixture', expiresIn: 300 };
  for (const v of [
    { error: 'denied' },
    { ...valid, url: 'https://elsewhere.invalid/' },
    { ...valid, expiresIn: 301 },
  ]) {
    invoke.mockResolvedValueOnce(result(v));
    await expect(sign('run', 'asset')).rejects.toThrow();
  }
  invoke.mockResolvedValue(result(valid));
  await sign('run', 'asset');
  await sign('run', 'asset');
  expect(invoke).toHaveBeenCalledTimes(5);
  expect(invoke).toHaveBeenLastCalledWith(
    'adventure-media?mode=preview&run=run&id=asset',
    expect.objectContaining({ method: 'POST' })
  );
});
