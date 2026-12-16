import type { Discovery } from '../../types/adventure';
import { Directory, File, Paths } from 'expo-file-system';
import * as Picker from 'expo-image-picker';
import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { compressImage } from '../../lib/storage';
import type { AdventurePhoto } from '../../types/adventure';
import { type Draft, upload } from './api';

export type LocalPhoto = Draft & { file: File };
const folder = (scope: string) => new Directory(Paths.document, 'adventure', scope);
const maxBytes = 10 * 1024 * 1024;
function check(file: File) {
  if (!file.exists || !file.size || file.size > maxBytes) throw new Error('Invalid photo');
}

// One atomic move into Documents commits both the JPEG and its retry identity.
// The app container path can change after an upgrade. Resolve it on every launch.
export function restore(scope: string): LocalPhoto | undefined {
  const dir = folder(scope);
  if (!dir.exists) return;
  const files = dir.list();
  if (!files.length) return;
  const file = files[0];
  const match = /^([a-f0-9-]{36})_(new|[a-f0-9-]{36})_(\d+)\.jpg$/i.exec(file.name);
  if (files.length !== 1 || !(file instanceof File) || !match) throw new Error('Check draft');
  const [, request, base, version] = match;
  return { file, request, ...(base === 'new' ? {} : { replaces: base, version: Number(version) }) };
}

export function stage(scope: string, file: File, previous?: AdventurePhoto): LocalPhoto {
  check(file);
  const dir = folder(scope);
  dir.create({ intermediates: true, idempotent: true });
  const request = randomUUID().toLowerCase();
  const target = new File(
    dir,
    [request, previous?.id ?? 'new', previous?.version ?? 0].join('_') + '.jpg'
  );
  const existing = restore(scope);
  if (existing && existing.file.uri !== file.uri) throw new Error('Unsent photo');
  file.move(target);
  return { file: target, request, replaces: previous?.id, version: previous?.version };
}

export async function capture(scope: string, camera: boolean, previous?: AdventurePhoto) {
  if (camera && !(await Picker.requestCameraPermissionsAsync()).granted)
    throw new Error('Permission');
  const pick = camera ? Picker.launchCameraAsync : Picker.launchImageLibraryAsync;
  const result = await pick({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return;
  const jpeg = new File(await compressImage(result.assets[0].uri));
  return stage(scope, jpeg, previous);
}

export async function sendPhoto(run: Discovery, local: LocalPhoto) {
  check(local.file);
  const bytes = await local.file.bytes();
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  const sha = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  return upload(run, local, bytes.buffer, sha);
}
