import { Directory, Paths } from 'expo-file-system';
import { encryptedStorage } from '../../lib/secure-storage';

const revoked = new Set<string>();
export const folder = (scope: string) => new Directory(Paths.document, 'adventure', scope);

// The private photo directories also index encrypted keys for deletion.
export function rememberScope(scope: string) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(scope) || scope.includes('..')) throw new Error('Invalid draft');
  const [mode, user, pair, , run] = scope.split('.');
  if (
    revoked.has(user) ||
    revoked.has(user + '.' + pair) ||
    (mode === 'preview' && revoked.has(user + '.' + pair + '.' + run))
  )
    throw new Error('Closed session');
  const dir = folder(scope);
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

// Only a confirmed deletion or preview reset retires drafts. Signing out,
// losing connectivity and temporary authorization failures must not erase them.
export async function clearAdventureDrafts(user: string, pair?: string, preview?: string) {
  revoked.add([user, pair, preview].filter(Boolean).join('.'));
  const root = new Directory(Paths.document, 'adventure');
  if (!root.exists) return;
  for (const dir of root.list()) {
    if (!(dir instanceof Directory)) continue;
    const [mode, actor, couple, , run] = dir.name.split('.');
    if (
      (mode !== 'preview' && mode !== 'live') ||
      actor !== user ||
      (pair && couple !== pair) ||
      (preview && (mode !== 'preview' || run !== preview))
    )
      continue;
    for (const kind of ['edit', 'answer', 'recovery', 'watched']) {
      const key = dir.name + '.' + kind;
      if ((await encryptedStorage.getItem(key)) !== null) await encryptedStorage.removeItem(key);
    }
    dir.delete();
  }
}
