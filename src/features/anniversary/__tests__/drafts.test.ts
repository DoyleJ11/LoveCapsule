import { clearAdventureDrafts, rememberScope } from '../drafts';
import { encryptedStorage } from '../../../lib/secure-storage';
const mockFolders = new Set<string>();
jest.mock('../../../lib/secure-storage', () => ({
  encryptedStorage: {
    getItem: jest.fn(async (key: string) =>
      key.endsWith('.edit') || key.endsWith('.watched') ? 'value' : null
    ),
    removeItem: jest.fn(async () => {}),
  },
}));
jest.mock('expo-file-system', () => ({
  Directory: class {
    exists = true;
    name: string;
    constructor(...parts: string[]) {
      this.name = parts.at(-1)!;
    }
    list() {
      return [...mockFolders].map(
        (name) => new (this.constructor as new (name: string) => unknown)(name)
      );
    }
    create() {
      mockFolders.add(this.name);
    }
    delete() {
      mockFolders.delete(this.name);
    }
  },
  Paths: { document: 'private' },
}));
it('purges just a reset preview, then an unpaired couple and finally the remaining account drafts', async () => {
  const scopes = [
    'preview.a.b.event.one.dinner',
    'preview.a.b.event.two.dinner',
    'live.a.b.event.one.dinner',
    'live.a.c.event.one.dinner',
    'live.x.b.event.one.dinner',
  ];
  scopes.forEach(rememberScope);
  await clearAdventureDrafts('a', 'b', 'one');
  expect([...mockFolders]).toEqual(scopes.slice(1));
  expect(encryptedStorage.removeItem).toHaveBeenCalledWith(scopes[0] + '.edit');
  expect(encryptedStorage.removeItem).toHaveBeenCalledWith(scopes[0] + '.watched');
  expect(() => rememberScope(scopes[0])).toThrow('Closed session');
  await clearAdventureDrafts('a', 'b');
  expect([...mockFolders]).toEqual(scopes.slice(3));
  expect(() => rememberScope(scopes[2])).toThrow('Closed session');
  await clearAdventureDrafts('a');
  expect([...mockFolders]).toEqual(scopes.slice(4));
  expect(encryptedStorage.removeItem).toHaveBeenCalledTimes(8);
});
