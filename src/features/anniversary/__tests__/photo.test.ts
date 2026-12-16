import { File } from 'expo-file-system';
import * as Picker from 'expo-image-picker';
import { digest, randomUUID } from 'expo-crypto';
import { upload } from '../api';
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
  (randomUUID as jest.Mock).mockReturnValueOnce(first).mockReturnValueOnce(second);
  const local = await capture('preview.actor.run', false, previous);
  expect(local?.file.uri).toContain(first);
  expect(restore('preview.other.run')).toBeUndefined();
  expect(restore('preview.actor.other')).toBeUndefined();
  expect(restore('live.actor.run')).toBeUndefined();
  expect(() => stage('preview.actor.run', new File('other.jpg'))).toThrow('Unsent photo');
  (digest as jest.Mock).mockResolvedValue(new Uint8Array([1, 255, 0]).buffer);
  (upload as jest.Mock).mockRejectedValueOnce(new Error('lost'));
  await expect(
    sendPhoto({ run: 'run', organizer: true, mode: 'preview' }, pier, restore('preview.actor.run')!)
  ).rejects.toThrow();
  const retry = restore('preview.actor.run')!;
  await sendPhoto({ run: 'run', organizer: true, mode: 'preview' }, pier, retry);
  expect(retry).toMatchObject({ request: first, replaces: previous.id, version: 4 });
  const calls = (upload as jest.Mock).mock.calls;
  expect(calls[0][2].request).toBe(calls[1][2].request);
  expect(calls[1][4]).toBe('01ff00');
  expect(restore('preview.actor.run')?.request).toBe(first);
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
