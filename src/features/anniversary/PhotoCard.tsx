import { useEffect, useRef, useState } from 'react';
import { Alert, Image, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import type { AdventurePhoto } from '../../types/adventure';
import { Conflict, Denied, editPhoto, sign } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { type LocalPhoto, capture, restore, sendPhoto, stage } from './photo';
import type { Sync } from './usePending';

function KeptPhoto({
  sync,
  photo,
  disabled,
}: {
  sync: Sync;
  photo: AdventurePhoto;
  disabled: boolean;
}) {
  const colors = useColors();
  const [uri, setUri] = useState<string>();
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [caption, setCaption] = useState(photo.caption);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { run } = sync;
  useEffect(() => {
    let active = true;
    setFailed(false);
    setUri(undefined);
    void sign(run, photo.id)
      .then((url) => {
        if (active) setUri(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [run, photo.id, attempt]);
  async function edit(value: string | null) {
    setSaving(true);
    setError('');
    try {
      const result = await editPhoto(run, photo, value);
      await sync.refresh(result.version);
    } catch (e) {
      if (e instanceof Denied) sync.deny();
      else {
        setError(
          e instanceof Conflict
            ? 'Photo changed in another session. Check the latest copy.'
            : 'Change unconfirmed. Refresh or retry.'
        );
        void sync.refresh();
      }
    } finally {
      setSaving(false);
    }
  }
  return (
    <View style={styles.group}>
      {failed ? (
        <Button title="Retry photo" onPress={() => retry((v) => v + 1)} />
      ) : uri ? (
        <Image
          accessibilityLabel="White Rock scrapbook photo"
          source={{ uri, cache: 'reload', headers: { 'Cache-Control': 'no-store' } }}
          style={styles.photo}
          resizeMode="contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Copy>Opening photo…</Copy>
      )}
      <Copy muted>Saved in your scrapbook</Copy>
      <TextInput
        value={caption}
        onChangeText={setCaption}
        maxLength={500}
        multiline
        editable={!saving && !disabled}
        accessibilityLabel="Photo caption"
        placeholder="Add a caption"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]}
      />
      {error ? <Copy>{error}</Copy> : null}
      {caption !== photo.caption ? (
        <Button
          title="Save caption"
          disabled={disabled}
          loading={saving}
          onPress={() => edit(caption)}
        />
      ) : null}
      <Button
        title="Remove photo"
        disabled={saving || disabled}
        onPress={() =>
          Alert.alert('Remove this photo?', 'Only the scrapbook copy will be removed.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => void edit(null) },
          ])
        }
      />
    </View>
  );
}

export function PhotoCard({
  sync,
  photos = [],
  onContinue,
}: {
  sync: Sync;
  photos?: AdventurePhoto[];
  onContinue?: () => void;
}) {
  const current = photos.find((p) => p.status === 'current' && p.slot === 'memory');
  const [draft, setDraft] = useState<LocalPhoto>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [attempt, reload] = useState(0);
  const sending = useRef(false);
  const { scope } = sync;
  useEffect(() => {
    try {
      setDraft(restore(scope));
      setLoaded(true);
      setError('');
    } catch {
      setError('Couldn’t read this phone’s photo. Retry or continue.');
    }
  }, [scope, attempt]);
  const received = !!draft && current?.request === draft.request;
  useEffect(() => {
    if (received && draft && !busy) {
      try {
        draft.file.delete();
        setDraft(undefined);
        setError('');
        setConflict(false);
      } catch {
        setError('Photo received. Couldn’t clear the local copy.');
      }
    }
  }, [busy, received, draft]);

  async function save(source: 'camera' | 'library' | 'retry' | 'replace') {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    let local = draft;
    try {
      if (source === 'camera' || source === 'library')
        local = await capture(scope, source === 'camera', current);
      else if (source === 'replace' && local) local = stage(scope, local.file, current);
      if (!local) return;
      setDraft(local);
      setConflict(false);
      const result = await sendPhoto(sync.run, local);
      await sync.refresh(result.version);
    } catch (e) {
      if (e instanceof Denied) sync.deny();
      else {
        setConflict(e instanceof Conflict);
        setError(
          local
            ? 'Couldn’t confirm this upload. Continue and retry later.'
            : 'Couldn’t keep this photo. Check permission and free space, or choose another photo.'
        );
        void sync.refresh();
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function discard() {
    try {
      draft?.file.delete();
      setDraft(undefined);
      setConflict(false);
      setError('');
    } catch {
      setError('Couldn’t discard the draft. Try again.');
    }
  }
  const stale =
    conflict || (draft && (draft.replaces !== current?.id || draft.version !== current?.version));
  const pending = photos.some((p) => p.status === 'pending' && p.request !== draft?.request);
  return (
    <Card>
      <Heading>A photo by the water</Heading>
      {current ? (
        <KeptPhoto
          key={current.id + ':' + current.version}
          sync={sync}
          photo={current}
          disabled={busy || !!draft}
        />
      ) : null}
      {error ? <Copy>{error}</Copy> : null}
      {pending ? (
        <Copy muted>An upload is still unconfirmed. The draft may be on another phone.</Copy>
      ) : null}
      {!loaded && error ? (
        <Button title="Retry local photo" onPress={() => reload((v) => v + 1)} />
      ) : null}
      {draft && !received ? (
        <View style={styles.group}>
          <Image
            source={{ uri: draft.file.uri }}
            style={styles.photo}
            resizeMode="contain"
            accessibilityLabel="Local photo draft"
          />
          <Copy>Saved on this phone · Waiting to sync</Copy>
          {stale ? (
            <Button
              title="Review upload"
              disabled={busy}
              onPress={() =>
                Alert.alert(
                  'Start a new upload?',
                  'The last request expired or the scrapbook changed. This will use the photo on this phone and replace any current scrapbook photo.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Use this photo', onPress: () => void save('replace') },
                  ]
                )
              }
            />
          ) : (
            <Button title="Retry upload" loading={busy} onPress={() => save('retry')} />
          )}
          <Button
            title="Discard local draft"
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Discard local draft?',
                'This deletes the copy waiting on this phone. A photo already received stays in the scrapbook.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Discard', style: 'destructive', onPress: discard },
                ]
              )
            }
          />
        </View>
      ) : loaded && !received ? (
        <View style={styles.group}>
          {!current ? <Copy muted>Optional · You can add a photo later.</Copy> : null}
          <Button
            icon="camera"
            title={current ? 'Retake photo' : 'Take photo'}
            disabled={busy}
            onPress={() => save('camera')}
          />
          <Button
            icon="image"
            title={current ? 'Choose replacement' : 'Choose photo'}
            disabled={busy}
            onPress={() => save('library')}
          />
        </View>
      ) : null}
      {onContinue && !current ? (
        <Button title="Continue without photo" onPress={onContinue} />
      ) : null}
    </Card>
  );
}
