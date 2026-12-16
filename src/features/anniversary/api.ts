import * as Location from 'expo-location';
import { supabase } from '../../lib/supabase';
import type {
  AdventurePhoto,
  PhotoTarget,
  AdventureStatus,
  Discovery,
  AdventureChapter,
  RecoveryAction,
  Repair,
} from '../../types/adventure';

export type Status = Extract<AdventureStatus, { available: true }>;
export type Recovery = {
  action: RecoveryAction;
  chapter?: AdventureChapter;
  repair?: Repair[];
  request: string;
  confirm: boolean;
};
export type Answer = { question: string; option: string };
export type Draft = { request: string; replaces?: string; version?: number };
export class Denied extends Error {}
export class Conflict extends Error {}

function checked<T>({ data, error }: { data: T | null; error: { code?: string } | null }): T {
  if (error?.code === '42501' || error?.code === 'PGRST301' || error?.code === 'PGRST303')
    throw new Denied();
  if (error?.code === '40001') throw new Conflict();
  if (error || data == null) throw new Error('Unconfirmed');
  return data;
}

// Resolve the target from the current discovery response, never from route mode/role.
function target({ run, mode }: Discovery) {
  return { p_run: run, p_mode: mode };
}
export async function discover() {
  const runs = checked(await supabase.rpc('adventure_list', {}));
  return runs.filter(
    (r) =>
      r.run &&
      typeof r.organizer === 'boolean' &&
      (r.mode === 'live' || (r.mode === 'preview' && r.organizer))
  );
}
function matches(a: Discovery, b: Discovery) {
  return a.mode === b.mode && a.run === b.run && a.organizer === b.organizer;
}
export async function read(run: Discovery, chapter?: AdventureChapter) {
  const status = checked(
    await supabase.rpc('adventure_status', { ...target(run), p_chapter: chapter })
  );
  if (!status.available || !matches(status, run) || (run.mode === 'live' && run.organizer))
    throw new Denied();
  return status;
}
export async function dashboard(run: Discovery) {
  if (!run.organizer) throw new Denied();
  const data = checked(await supabase.rpc('adventure_dashboard', target(run)));
  if (!matches(data, run)) throw new Denied();
  return data;
}

export class LocationError extends Error {}
async function position(radius: number) {
  if (!(await Location.requestForegroundPermissionsAsync()).granted)
    throw new LocationError(
      'Allow location in Settings and try again, or ask for a manual unlock.'
    );
  const { coords, timestamp } = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
  });
  const { latitude: lat, longitude: lng, accuracy } = coords;
  const age = Date.now() - timestamp;
  if (
    accuracy == null ||
    ![lat, lng, accuracy, age].every(Number.isFinite) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    accuracy < 0 ||
    accuracy > Math.min(100, radius) ||
    age < 0 ||
    age > 120000
  )
    throw new LocationError(
      'The location reading was imprecise or out of date. Try again outside.'
    );
  return { lat, lng, accuracy, capturedAt: new Date(timestamp).toISOString() };
}

export type Visit =
  | { action: 'begin' | 'done' | 'open' }
  | { action: 'arrive'; radius?: number }
  | { action: 'answer'; answer: Answer };
export async function visit(run: Discovery, chapter: AdventureChapter | undefined, intent: Visit) {
  const { action } = intent;
  if ((action !== 'begin' && !chapter) || (run.mode === 'live' && run.organizer))
    throw new Denied();
  if (intent.action === 'arrive' && chapter === 'dinner' && intent.radius == null)
    throw new Denied();
  return checked(
    await supabase.rpc('adventure_visit', {
      ...target(run),
      p_action: action,
      p_chapter: action === 'begin' ? null : chapter,
      ...(intent.action === 'answer'
        ? { p_key: intent.answer.question, p_value: intent.answer.option }
        : {}),
      ...(intent.action === 'arrive' && intent.radius != null
        ? { p_sample: await position(intent.radius) }
        : {}),
    })
  );
}

export async function recover(run: Discovery, intent: Recovery) {
  if (!run.organizer || (intent.action === 'reset_preview' && run.mode !== 'preview'))
    throw new Denied();
  const result = checked(
    await supabase.rpc('adventure_override', {
      ...target(run),
      p_request: intent.request,
      p_action: intent.action,
      p_reason: run.mode === 'preview' ? 'rehearsal' : 'recovery',
      p_chapter: intent.chapter,
      p_confirm: intent.confirm,
      p_repair: intent.repair,
    })
  );
  if (
    !Number.isInteger(result.version) ||
    !result.changes ||
    (intent.action === 'reset_preview' && !result.changes.newPreview)
  )
    throw new Error('Unconfirmed');
  return result;
}

function endpoint(run: Discovery, id: string) {
  return (
    'adventure-media?mode=' +
    run.mode +
    '&run=' +
    encodeURIComponent(run.run) +
    '&id=' +
    encodeURIComponent(id)
  );
}
export async function sign(run: Discovery, id: string) {
  const { data, error } = await supabase.functions.invoke<{
    url: string;
    expiresIn: number;
    error?: string;
  }>(endpoint(run, id), { method: 'POST', timeout: 15000 });
  if (
    error ||
    !data ||
    data.error ||
    !data.url ||
    !(data.expiresIn > 0 && data.expiresIn <= 300) ||
    new URL(data.url).protocol !== 'https:' ||
    new URL(data.url).origin !== new URL(process.env.EXPO_PUBLIC_SUPABASE_URL!).origin
  )
    throw new Error('Media unavailable');
  return data.url;
}

export async function upload(
  run: Discovery,
  photo: PhotoTarget,
  draft: Draft,
  bytes: ArrayBuffer,
  sha256: string
) {
  const intent = checked(
    await supabase.rpc('adventure_prepare_photo', {
      ...target(run),
      p_chapter: photo.chapter,
      p_slot: photo.slot,
      p_request: draft.request,
      p_replaces: draft.replaces,
      p_base_version: draft.version,
      p_bytes: bytes.byteLength,
      p_sha256: sha256,
    })
  );
  // The previous PUT can have committed even when its response never arrived.
  if (intent.status === 'current') return intent;
  if (intent.status !== 'pending') throw new Conflict();
  const { data, error } = await supabase.functions.invoke<{
    id: string;
    version: number;
    committedAt: string;
    error?: string;
  }>(endpoint(run, intent.id), {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: bytes,
    timeout: 45000,
  });
  if (
    error ||
    !data ||
    data.error ||
    data.id !== intent.id ||
    !data.committedAt ||
    !Number.isInteger(data.version)
  )
    throw new Error('Upload unconfirmed');
  return data;
}

export async function editPhoto(run: Discovery, photo: AdventurePhoto, caption: string | null) {
  return checked(
    await supabase.rpc('adventure_edit_photo', {
      ...target(run),
      p_id: photo.id,
      p_version: photo.version,
      p_caption: caption,
      p_remove: caption === null,
    })
  );
}
