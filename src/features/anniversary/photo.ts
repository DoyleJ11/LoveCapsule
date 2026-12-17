import type { Discovery, PhotoTarget, AdventurePhoto } from '../../types/adventure';
import { File } from 'expo-file-system';
import * as Picker from 'expo-image-picker';
import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { compressImage } from '../../lib/storage';
import { type Draft, upload } from './api';
import { folder, rememberScope } from './drafts';

export type LocalPhoto = Draft & { file: File; scope: string; source: boolean };
const maxBytes = 10 * 1024 * 1024;
function check(file: File) {
  if (!file.exists || !file.size || file.size > maxBytes) throw new Error('Invalid photo');
}

// Move the picker's private copy before the first asynchronous conversion.
// After an interruption either the source or the finished JPEG can survive.
// Resolve the app container path again on each launch, including upgrades.
export function restore(scope: string): LocalPhoto | undefined {
  const dir = folder(scope);
  if (!dir.exists) return;
  const files = dir.list();
  if (!files.length) return;
  const file = files.find((f) => /_\d+\.jpg$/.test(f.name)) ?? files[0];
  const match = /^([a-f0-9-]{36})_(new|[a-f0-9-]{36})_(\d+)\.(jpg|source\.[a-z0-9]{1,10})$/i.exec(
    file.name
  );
  if (!(file instanceof File) || !match) throw new Error('Check draft');
  const [, request, base, version, suffix] = match;
  if (files.length > 1) {
    const raw = files.find((f) => f !== file);
    if (
      files.length !== 2 ||
      suffix !== 'jpg' ||
      !(raw instanceof File) ||
      !raw.name.startsWith(file.name.slice(0, -3) + 'source.')
    )
      throw new Error('Check draft');
    check(file);
    raw.delete();
  }
  return {
    file,
    scope,
    source: suffix !== 'jpg',
    request,
    ...(base === 'new' ? {} : { replaces: base, version: Number(version) }),
  };
}

export function stage(
  scope: string,
  file: File,
  previous?: AdventurePhoto,
  source = false
): LocalPhoto {
  if (!source) check(file);
  else if (!file.exists || !file.size) throw new Error('Empty selection');
  const dir = rememberScope(scope);
  const existing = restore(scope);
  if (existing && existing.file.uri !== file.uri) throw new Error('Unsent photo');
  const request = randomUUID().toLowerCase();
  const suffix = source
    ? '.source.' + (/\.([a-z0-9]{1,10})$/i.exec(file.name)?.[1] ?? 'img')
    : '.jpg';
  const target = new File(
    dir,
    [request, previous?.id ?? 'new', previous?.version ?? 0].join('_') + suffix
  );
  file.move(target);
  return {
    file: target,
    source,
    scope,
    request,
    replaces: previous?.id,
    version: previous?.version,
  };
}

export async function capture(scope: string, camera: boolean, previous?: AdventurePhoto) {
  if (camera && !(await Picker.requestCameraPermissionsAsync()).granted)
    throw new Error('Permission');
  const pick = camera ? Picker.launchCameraAsync : Picker.launchImageLibraryAsync;
  const result = await pick({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return;
  return stage(scope, new File(result.assets[0].uri), previous, true);
}

export async function sendPhoto(
  run: Discovery,
  target: PhotoTarget,
  local: LocalPhoto,
  signal?: AbortSignal,
  onPrepared?: (draft: LocalPhoto) => void
) {
  const [mode, actor, pair, event, id, chapter, slot = 'memory', ...extra] = local.scope.split('.');
  if (
    !actor ||
    !pair ||
    !event ||
    mode !== run.mode ||
    id !== run.run ||
    chapter !== target.chapter ||
    slot !== target.slot ||
    extra.length ||
    restore(local.scope)?.request !== local.request
  )
    throw new Error('Photo scope changed');
  if (local.source) {
    const jpeg = new File(await compressImage(local.file.uri));
    check(jpeg);
    // A discard, new draft or account deletion can race compression.
    const active = restore(local.scope);
    if (signal?.aborted || active?.request !== local.request || !active.source)
      throw new Error('Draft changed');
    const dest = new File(folder(local.scope), local.file.name.replace(/\.source\..+$/, '.jpg'));
    jpeg.move(dest);
    local.file.delete();
    local = { ...local, file: dest, source: false };
    onPrepared?.(local);
  }
  check(local.file);
  const bytes = await local.file.bytes();
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  const sha = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  if (signal?.aborted) throw new Error('Closed session');
  return upload(run, target, local, bytes.buffer, sha, signal);
}
