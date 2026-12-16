import * as Location from 'expo-location';
import { supabase } from '../../lib/supabase';
import type { AdventurePhoto, AdventureStatus } from '../../types/adventure';

export type Status = Extract<AdventureStatus, { available: true }>;
export type Recovery = 'location' | 'skip' | 'reveal';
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

// Deliberately no mode argument or route-supplied target in the preview client.
function target(run: string) {
  return { p_run: run, p_mode: 'preview' };
}
export async function discover() {
  const runs = checked(await supabase.rpc('adventure_list', {}));
  return runs.filter((r) => r.mode === 'preview' && r.organizer === true).map((r) => r.run);
}

export async function read(run: string) {
  const status = checked(
    await supabase.rpc('adventure_status', {
      ...target(run),
      p_chapter: 'white-rock',
    })
  );
  if (!status.available || status.run !== run || status.mode !== 'preview' || !status.organizer)
    throw new Denied();
  return status;
}

async function position(radius: number) {
  if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error('Permission');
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
    throw new Error('Poor fix');
  return { lat, lng, accuracy, capturedAt: new Date(timestamp).toISOString() };
}

export type Visit =
  | { action: 'begin' | 'done' | 'open' }
  | { action: 'arrive'; radius?: number }
  | { action: 'answer'; answer: Answer };
export async function visit(run: string, intent: Visit) {
  const { action } = intent;
  return checked(
    await supabase.rpc('adventure_visit', {
      ...target(run),
      p_action: action,
      p_chapter: action === 'begin' ? null : 'white-rock',
      ...(intent.action === 'answer'
        ? { p_key: intent.answer.question, p_value: intent.answer.option }
        : {}),
      ...(intent.action === 'arrive' && intent.radius != null
        ? { p_sample: await position(intent.radius) }
        : {}),
    })
  );
}

export async function recover(run: string, action: Recovery, request: string) {
  return checked(
    await supabase.rpc('adventure_override', {
      ...target(run),
      p_request: request,
      p_action: action,
      p_reason: 'rehearsal',
      p_chapter: 'white-rock',
    })
  );
}

function endpoint(run: string, id: string) {
  return (
    'adventure-media?mode=preview&run=' + encodeURIComponent(run) + '&id=' + encodeURIComponent(id)
  );
}
export async function sign(run: string, id: string) {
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

export async function upload(run: string, draft: Draft, bytes: ArrayBuffer, sha256: string) {
  const intent = checked(
    await supabase.rpc('adventure_prepare_photo', {
      ...target(run),
      p_chapter: 'white-rock',
      p_slot: 'memory',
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

export async function editPhoto(run: string, photo: AdventurePhoto, caption: string | null) {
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
