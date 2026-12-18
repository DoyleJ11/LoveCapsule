import * as Location from 'expo-location';
import { supabase } from '../../../lib/supabase';
import {
  Conflict,
  Denied,
  dashboard,
  discover,
  read,
  visit,
  recover,
  upload,
  sign,
  removePhoto,
} from '../api';

jest.mock('expo-location', () => ({
  Accuracy: { High: 6 },
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));
const rpc = supabase.rpc as jest.Mock;
const invoke = jest.fn();
Object.assign(supabase, { functions: { invoke } });
const preview = { run: 'run', mode: 'preview', organizer: true } as const;
const live = { run: 'second', mode: 'live', organizer: false } as const;
const scope = { p_run: 'run', p_mode: 'preview' };
const result = (data: unknown) => ({ data, error: null });
const pier = { chapter: 'white-rock', slot: 'memory' } as const;
const draft = { request: 'op', replaces: 'prior', version: 3 };
const bytes = new Uint8Array([255, 216, 255, 217]).buffer;
const oldUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const link =
  'https://example.invalid/storage/v1/object/sign/anniversary-media/a/' +
  '0'.repeat(8) +
  '-0000-0000-0000-' +
  '0'.repeat(12) +
  '?token=fixture';

beforeEach(() => {
  jest.resetAllMocks();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.invalid';
});
afterAll(() => {
  if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  else process.env.EXPO_PUBLIC_SUPABASE_URL = oldUrl;
});
it('allows live participants and organizers, rejects non-organizer previews and mismatched status', async () => {
  const row = { run: 'run', mode: 'preview', organizer: true };
  const excluded = [
    { ...row, mode: 'live' },
    { ...row, organizer: false },
  ];
  rpc.mockResolvedValueOnce(result([...excluded, row]));
  expect(await discover()).toEqual([excluded[0], row]);
  for (const status of [...excluded, { ...row, run: 'other' }, { ...row, available: false }]) {
    rpc.mockResolvedValueOnce(result({ available: true, ...status }));
    await expect(read(preview)).rejects.toBeInstanceOf(Denied);
  }
  rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  await expect(read(preview)).rejects.toBeInstanceOf(Denied);
  expect(invoke).not.toHaveBeenCalled();
});
it('checks one selected arrival, refuses bad fixes, and skips permission when GPS is bypassed', async () => {
  const permission = Location.requestForegroundPermissionsAsync as jest.Mock;
  const fix = Location.getCurrentPositionAsync as jest.Mock;
  const arrive = () => visit(preview, 'white-rock', { action: 'arrive', radius: 50 });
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
  await visit(preview, 'white-rock', { action: 'arrive' });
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
    await recover(preview, { action, chapter: 'white-rock', request: 'intent', confirm: true });
    expect(rpc).toHaveBeenCalledWith('adventure_override', {
      ...scope,
      p_action: action,
      p_request: 'intent',
      p_reason: 'rehearsal',
      p_confirm: true,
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
  await expect(upload(preview, pier, draft, bytes, 'digest')).rejects.toThrow();
  await expect(upload(preview, pier, draft, bytes, 'digest')).resolves.toEqual(receipt);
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
    await expect(upload(preview, pier, draft, bytes, 'digest')).rejects.toThrow();
  }
  rpc
    .mockResolvedValueOnce(result({ id: 'a', status: 'expired' }))
    .mockResolvedValueOnce({ error: { code: '40001' } });
  await expect(upload(preview, pier, draft, bytes, 'digest')).rejects.toBeInstanceOf(Conflict);
  await expect(upload(preview, pier, draft, bytes, 'digest')).rejects.toBeInstanceOf(Conflict);
  expect(invoke).toHaveBeenCalledTimes(2);
});
it('cancels a pending preparation before sending bytes after a scope change', async () => {
  const controller = new AbortController();
  rpc.mockResolvedValueOnce(result({ id: 'pending', status: 'pending' }));
  const op = upload(preview, pier, draft, bytes, 'digest', controller.signal);
  controller.abort();
  await expect(op).rejects.toThrow();
  expect(invoke).not.toHaveBeenCalled();
});

it('distinguishes expired authentication and rejected access from an offline retry', async () => {
  for (const value of [
    { error: { context: { status: 401 } } },
    { error: { context: { status: 403 } } },
    result({ error: 'Unavailable' }),
  ]) {
    invoke.mockResolvedValueOnce(value);
    await expect(sign(preview, 'clip')).rejects.toBeInstanceOf(Denied);
  }
  rpc.mockResolvedValue(result({ id: 'photo', status: 'pending' }));
  invoke.mockResolvedValueOnce(result({ error: 'Refresh photo status' }));
  await expect(upload(preview, pier, draft, bytes, 'digest')).rejects.toBeInstanceOf(Conflict);
  invoke.mockResolvedValueOnce({ error: { context: { status: 503 } } });
  await expect(sign(preview, 'clip')).rejects.toThrow('Media unavailable');
});

it('removes only the exact photo and version without sending a caption update', async () => {
  rpc.mockResolvedValue(result({ version: 2 }));
  await removePhoto(preview, { id: 'prior', version: 3 });
  expect(rpc).toHaveBeenLastCalledWith('adventure_edit_photo', {
    ...scope,
    p_id: 'prior',
    p_version: 3,
    p_caption: null,
    p_remove: true,
  });
});
it('renews only from the authorized endpoint and rejects unrelated origins or overlong grants', async () => {
  const valid = { url: link, expiresIn: 300 };
  for (const v of [
    { error: 'denied' },
    { ...valid, url: link.replace('example.invalid', 'elsewhere.invalid') },
    { ...valid, url: link.replace('anniversary-media', 'entry-media') },
    { ...valid, url: link.replace('/sign/', '/public/') },
    { ...valid, url: link.split('?')[0] },
    { ...valid, expiresIn: 301 },
  ]) {
    invoke.mockResolvedValueOnce(result(v));
    await expect(sign(preview, 'asset')).rejects.toThrow();
  }
  invoke.mockResolvedValue(result(valid));
  await sign(preview, 'asset');
  await sign(preview, 'asset');
  expect(invoke).toHaveBeenCalledTimes(8);
  expect(invoke).toHaveBeenLastCalledWith(
    'adventure-media?mode=preview&run=run&id=asset',
    expect.objectContaining({ method: 'POST' })
  );
});

it('binds player writes, signing and the selected chapter to the discovered live run', async () => {
  rpc.mockResolvedValueOnce(result({ ...live, available: true, version: 1 }));
  await read(live, 'robson');
  expect(rpc).toHaveBeenCalledWith('adventure_status', {
    p_run: 'second',
    p_mode: 'live',
    p_chapter: 'robson',
  });
  rpc.mockResolvedValue(result({ version: 2 }));
  await visit(live, 'art-gallery', { action: 'arrive' });
  expect(rpc).toHaveBeenLastCalledWith('adventure_visit', {
    p_run: 'second',
    p_mode: 'live',
    p_chapter: 'art-gallery',
    p_action: 'arrive',
  });
  await expect(visit(live, 'dinner', { action: 'arrive' })).rejects.toBeInstanceOf(Denied);
  await expect(
    visit({ ...live, organizer: true }, undefined, { action: 'begin' })
  ).rejects.toBeInstanceOf(Denied);
  expect(rpc).toHaveBeenCalledTimes(2);
  invoke.mockResolvedValue(result({ url: link, expiresIn: 300 }));
  await sign(live, 'clip');
  expect(invoke).toHaveBeenCalledWith(
    'adventure-media?mode=live&run=second&id=clip',
    expect.anything()
  );
});

it('cannot read organizer summaries as a participant or send preview reset to live', async () => {
  const organizer = { ...live, organizer: true };
  const reset = { action: 'reset_preview', request: 'req', confirm: true } as const;
  await expect(dashboard(live)).rejects.toBeInstanceOf(Denied);
  await expect(recover(live, reset)).rejects.toBeInstanceOf(Denied);
  await expect(recover(organizer, reset)).rejects.toBeInstanceOf(Denied);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce(result(preview));
  await expect(dashboard(organizer)).rejects.toBeInstanceOf(Denied);
  rpc.mockResolvedValueOnce(
    result({ version: 3, changes: { dinner: { location: true, video: true } } })
  );
  await recover(organizer, { ...reset, chapter: 'dinner', action: 'repair', repair: ['location'] });
  expect(rpc).toHaveBeenLastCalledWith('adventure_override', {
    p_run: 'second',
    p_mode: 'live',
    p_action: 'repair',
    p_chapter: 'dinner',
    p_confirm: true,
    p_repair: ['location'],
    p_request: 'req',
    p_reason: 'recovery',
  });
});

it.each([
  ['granville', 'reminder'],
  ['art-gallery', 'memory'],
  ['robson', 'memory'],
  ['head-spa', 'memory'],
  ['dinner', 'memory'],
] as const)('prepares %s in its own slot', async (chapter, slot) => {
  rpc.mockResolvedValueOnce(result({ id: 'picture', status: 'current', version: 2 }));
  await upload(live, { chapter, slot }, draft, bytes, 'digest');
  expect(rpc).toHaveBeenCalledWith(
    'adventure_prepare_photo',
    expect.objectContaining({
      p_run: 'second',
      p_mode: 'live',
      p_chapter: chapter,
      p_slot: slot,
      p_request: 'op',
    })
  );
  expect(invoke).not.toHaveBeenCalled();
});

it('uses dedicated read-only access for the discovered live organizer and denies writes', async () => {
  const organizer = { ...live, organizer: true };
  const page = { ...organizer, available: true, revision: 2, version: 8 };
  rpc
    .mockResolvedValueOnce(result(page))
    .mockResolvedValueOnce(result({ ...page, organizer: false }));
  await expect(read(organizer, 'dinner')).resolves.toEqual(page);
  expect(rpc).toHaveBeenCalledWith('adventure_scrapbook', {
    p_run: live.run,
    p_mode: 'live',
    p_chapter: 'dinner',
  });
  await expect(read(organizer)).rejects.toBeInstanceOf(Denied);
  await expect(upload(organizer, pier, draft, bytes, 'digest')).rejects.toBeInstanceOf(Denied);
  await expect(removePhoto(organizer, { id: 'photo', version: 1 })).rejects.toBeInstanceOf(Denied);
  expect(rpc).toHaveBeenCalledTimes(2);
  invoke.mockResolvedValueOnce(result({ url: link, expiresIn: 300 }));
  await sign(organizer, 'photo');
  expect(invoke).toHaveBeenCalledWith(
    'adventure-media?mode=live&run=second&id=photo&view=book',
    expect.objectContaining({ method: 'POST' })
  );
});
it('acknowledges the intro without sampling location or choosing a chapter', async () => {
  rpc.mockResolvedValue(result({ version: 2 }));
  await visit(live, undefined, { action: 'begin' });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('adventure_visit', {
    p_run: live.run,
    p_mode: live.mode,
    p_action: 'begin',
    p_chapter: null,
  });
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});
