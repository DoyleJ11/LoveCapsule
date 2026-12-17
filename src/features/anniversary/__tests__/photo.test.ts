import { File } from 'expo-file-system';
import * as Picker from 'expo-image-picker';
import { digest, randomUUID } from 'expo-crypto';
import { upload } from '../api';
import { compressImage } from '../../../lib/storage';
import { capture, restore, stage, sendPhoto } from '../photo';

jest.mock('../api', () => ({ upload: jest.fn() }));
jest.mock('../../../lib/storage', () => ({ compressImage: jest.fn(async () => 'converted.jpg') }));
jest.mock('expo-crypto', () => ({
  digest: jest.fn(),
  randomUUID: jest.fn(),
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
}));
jest.mock('expo-file-system', () => {
  const files = new Set<string>();
  class FakeFile {
    uri: string;
    constructor(parent: string | { uri: string }, name?: string) {
      this.uri = typeof parent === 'string' ? parent : parent.uri + '/' + name;
    }
    exists = true;
    size = 4;
    get name() {
      return this.uri.split('/').pop();
    }
    async bytes() {
      return new Uint8Array([255, 216, 255, 217]);
    }
    delete() {
      files.delete(this.uri);
      this.exists = false;
    }
    move(next: FakeFile) {
      files.delete(this.uri);
      files.add(next.uri);
      this.uri = next.uri;
    }
  }
  class FakeDir {
    exists = true;
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    create() {}
    list() {
      return [...files].filter((f) => f.startsWith(this.uri + '/')).map((f) => new FakeFile(f));
    }
  }
  return { File: FakeFile, Directory: FakeDir, Paths: { document: 'private' } };
});

const pier = { chapter: 'white-rock', slot: 'memory' } as const;
const first = '12345678-1234-1234-1234-111111111111';
const second = '12345678-1234-1234-1234-222222222222';
const previous = {
  id: '12345678-1234-1234-1234-333333333333',
  version: 4,
  status: 'current' as const,
  request: 'old',
  slot: 'memory',
  caption: '',
  committedAt: 'now',
};
it('recovers the same scoped operation and prior edit version from disk before retrying', async () => {
  (randomUUID as jest.Mock).mockReturnValueOnce(first);
  const scope = 'preview.actor.pair.event.run.white-rock';
  const local = await capture(scope, false, previous);
  expect(local?.file.uri).toContain(first);
  for (const part of ['preview', 'actor', 'pair', 'event', 'run', 'white-rock']) {
    expect(restore(scope.replace(part, 'other'))).toBeUndefined();
  }
  expect(() => stage(scope, new File('other.jpg'))).toThrow('Unsent photo');
  (digest as jest.Mock).mockResolvedValue(new Uint8Array([1, 255, 0]).buffer);
  (upload as jest.Mock).mockRejectedValueOnce(new Error('lost'));
  await expect(
    sendPhoto({ run: 'run', organizer: true, mode: 'preview' }, pier, restore(scope)!)
  ).rejects.toThrow();
  const retry = restore(scope)!;
  await sendPhoto({ run: 'run', organizer: true, mode: 'preview' }, pier, retry);
  expect(retry).toMatchObject({ request: first, replaces: previous.id, version: 4 });
  const calls = (upload as jest.Mock).mock.calls;
  expect(calls[0][2].request).toBe(calls[1][2].request);
  expect(calls[1][4]).toBe('01ff00');
  expect(restore(scope)?.request).toBe(first);
});

it('refuses to relabel a restored draft for a different run, mode, chapter or slot', async () => {
  (randomUUID as jest.Mock).mockReturnValueOnce(second);
  (upload as jest.Mock).mockClear();
  const scope = 'preview.author.pair.event.run.granville.treat';
  const original = { mode: 'preview', run: 'run', organizer: true } as const;
  const hunt = { chapter: 'granville', slot: 'treat' } as const;
  const draft = stage(scope, new File('draft.jpg'));
  await expect(sendPhoto({ ...original, run: 'new' }, hunt, draft)).rejects.toThrow('scope');
  await expect(sendPhoto({ ...original, mode: 'live' }, hunt, draft)).rejects.toThrow('scope');
  await expect(sendPhoto(original, pier, draft)).rejects.toThrow('scope');
  await expect(sendPhoto(original, { ...hunt, slot: 'silos' }, draft)).rejects.toThrow('scope');
  expect(upload).not.toHaveBeenCalled();
  expect(restore(scope)?.request).toBe(second);
});
it('does not create a draft on camera denial, picker cancellation or oversize JPEG', async () => {
  (Picker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValueOnce({ granted: false });
  await expect(capture('preview.empty', true)).rejects.toThrow();
  expect(Picker.launchCameraAsync).not.toHaveBeenCalled();
  (Picker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({ canceled: true });
  expect(await capture('preview.empty', false)).toBeUndefined();
  const huge = new File('huge.jpg');
  Object.defineProperty(huge, 'size', { value: 10 * 1024 * 1024 + 1 });
  expect(() => stage('preview.empty', huge)).toThrow();
  expect(restore('preview.empty')).toBeUndefined();
});

it('keeps independent hunt drafts across slots, chapters and runs', async () => {
  (randomUUID as jest.Mock).mockReturnValueOnce(first).mockReturnValueOnce(second);
  await capture('live.member.event.run.granville.silos', false);
  await capture('live.member.event.run.granville.treat', false);
  expect(restore('live.member.event.run.granville.silos')?.request).toBe(first);
  expect(restore('live.member.event.run.granville.treat')?.request).toBe(second);
  expect(restore('preview.member.event.run.granville.silos')).toBeUndefined();
  expect(restore('live.member.event.run.robson')).toBeUndefined();
});

it('recovers a picker copy interrupted before JPEG conversion, then retries only the JPEG', async () => {
  const scope = 'live.actor.pair.event.run.dinner';
  (randomUUID as jest.Mock).mockReturnValue(first);
  (compressImage as jest.Mock).mockRejectedValueOnce(new Error('No space'));
  const run = { run: 'run', organizer: false, mode: 'live' } as const;
  const target = { chapter: 'dinner', slot: 'memory' } as const;
  const picked = await capture(scope, false, previous);
  expect(restore(scope)?.request).toBe(picked?.request);
  await expect(sendPhoto(run, target, picked!)).rejects.toThrow('No space');
  expect(restore(scope)).toMatchObject({
    request: picked?.request,
    version: 4,
    replaces: previous.id,
  });
  (digest as jest.Mock).mockResolvedValue(new Uint8Array([1, 255, 0]).buffer);
  (upload as jest.Mock).mockRejectedValueOnce(new Error('offline'));
  await expect(sendPhoto(run, target, restore(scope)!)).rejects.toThrow('offline');
  const saved = restore(scope)!;
  expect(saved.request).toBe(picked?.request);
  expect(saved.file.name).toMatch(/_4\.jpg$/);
  (compressImage as jest.Mock).mockClear();
  await sendPhoto(run, target, saved);
  expect(compressImage).not.toHaveBeenCalled();
});
