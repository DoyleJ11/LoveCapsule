import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Image, TextInput, View } from 'react-native';
import { Button } from '../../components/Button';
import type { AdventurePhoto, PhotoTarget } from '../../types/adventure';
import { Conflict, Denied, editPhoto, sharedBook, sign } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { type LocalPhoto, capture, restore, sendPhoto, stage } from './photo';
import { memoryTime } from './Scrapbook';
import { usePending, type Sync } from './usePending';

type PhotoProps = { sync: Sync; id: string; label: string };
export function PrivatePhoto(props: PhotoProps) {
  if (props.sync.visible === false) return null;
  return <AuthorizedPhoto key={props.sync.scope + '.' + props.id} {...props} />;
}

function AuthorizedPhoto({ sync, id, label }: PhotoProps) {
  const [uri, setUri] = useState<string>();
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const { run, deny } = sync;
  useLayoutEffect(() => {
    const controller = new AbortController();
    void sign(run, id, controller.signal)
      .then((url) => {
        if (!controller.signal.aborted) setUri(url);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof Denied) deny();
        else setFailed(true);
      });
    return () => controller.abort();
  }, [run, id, attempt, deny]);

  return (
    <>
      {failed ? (
        <Button
          title="Retry photo"
          onPress={() => {
            setFailed(false);
            setUri(undefined);
            retry((v) => v + 1);
          }}
        />
      ) : uri ? (
        <Image
          accessibilityLabel={label}
          source={{ uri, cache: 'reload', headers: { 'Cache-Control': 'no-store' } }}
          style={styles.photo}
          resizeMode="contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Copy>Opening photo…</Copy>
      )}
    </>
  );
}

type PhotoEdit = Pick<AdventurePhoto, 'id' | 'version'> & { caption: string | null };

function KeptPhoto({
  sync,
  photo,
  disabled,
  label,
  submit,
}: {
  sync: Sync;
  photo: AdventurePhoto;
  disabled: boolean;
  label?: string;
  submit: (edit: PhotoEdit, stored: () => void) => Promise<void>;
}) {
  const colors = useColors();
  const [input, setInput] = useState<{ text: string; version: number }>();
  const caption = input?.text ?? photo.caption;
  const stale = !!input && input.version !== photo.version;
  function edit(value: string | null) {
    if (disabled || stale) return;
    void submit({ id: photo.id, version: photo.version, caption: value }, () =>
      setInput(undefined)
    );
  }
  return (
    <View style={styles.group}>
      {label ? <PrivatePhoto sync={sync} id={photo.id} label={label} /> : null}
      <Copy muted>Saved in your scrapbook</Copy>
      {photo.committedAt ? <Copy muted>Added · {memoryTime(photo.committedAt)}</Copy> : null}
      <TextInput
        value={caption}
        onChangeText={(text) =>
          setInput(
            text === photo.caption ? undefined : { text, version: input?.version ?? photo.version }
          )
        }
        maxLength={500}
        multiline
        editable={!disabled && !stale}
        accessibilityLabel="Photo caption"
        placeholder="Add a caption"
        placeholderTextColor={colors.textMuted}
        style={[styles.input, { color: colors.text, borderColor: colors.border }]}
      />
      {stale ? (
        <>
          <Copy>Caption changed elsewhere. Latest caption: {photo.caption || 'None'}</Copy>
          <Button title="Use latest caption" onPress={() => setInput(undefined)} />
        </>
      ) : caption !== photo.caption ? (
        <Button title="Save caption" disabled={disabled} onPress={() => edit(caption)} />
      ) : null}
      <Button
        title="Remove photo"
        disabled={disabled || stale}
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

type CardProps = {
  sync: Sync;
  photos?: AdventurePhoto[];
  target: PhotoTarget;
  title: string;
  paired?: boolean;
  action?: (hasPhoto: boolean) => ReactNode;
  onContinue?: () => void;
};

export function PhotoCard(props: CardProps) {
  if (!sharedBook(props.sync.run)) return <EditablePhoto {...props} />;
  const { sync, target, photos, title, paired } = props;
  const saved = photos?.find((p) => p.slot === target.slot && p.status === 'current');
  return (
    <Card>
      <Heading>{title}</Heading>
      {saved ? (
        <>
          {!paired ? <PrivatePhoto sync={sync} id={saved.id} label={title} /> : null}
          {saved.caption ? <Copy>{saved.caption}</Copy> : null}
          {saved.committedAt ? <Copy muted>Added · {memoryTime(saved.committedAt)}</Copy> : null}
        </>
      ) : (
        <Copy muted>No saved photo yet</Copy>
      )}
    </Card>
  );
}

function EditablePhoto({
  sync,
  photos = [],
  target,
  title,
  paired = false,
  action,
  onContinue,
}: CardProps) {
  const current = photos.find((p) => p.status === 'current' && p.slot === target.slot);
  const [draft, setDraft] = useState<LocalPhoto>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [attempt, reload] = useState(0);
  const sending = useRef(false);
  const session = useRef<AbortController | null>(null);
  // Keep White Rock's existing on-device path across upgrades.
  const scope = target.slot === 'memory' ? sync.scope : sync.scope + '.' + target.slot;
  const change = usePending<PhotoEdit>({ ...sync, scope }, 'edit', (edit) =>
    editPhoto(sync.run, edit, edit.caption)
  );
  const edit = change.pending;
  const matches = edit && current?.id === edit.id && current.version === edit.version;
  // A lost response or force quit can leave an edit whose effect is already
  // visible. Never apply it to a replacement or rebase it to a newer version.
  const confirmed =
    edit &&
    (edit.caption === null
      ? !current
      : current?.id === edit.id &&
        current.version > edit.version &&
        current.caption === edit.caption);
  const { busy: changing, discard: clearChange } = change;
  useEffect(() => {
    if (confirmed && !changing) void clearChange();
  }, [confirmed, changing, clearChange]);
  const editing = change.busy || change.loading || !!edit;
  useLayoutEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => controller.abort();
  }, [scope]);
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
    const signal = session.current?.signal;
    if (sending.current || !signal || signal.aborted || editing) return;
    sending.current = true;
    setBusy(true);
    setError('');
    let local = draft;
    try {
      if (source === 'camera' || source === 'library')
        local = await capture(scope, source === 'camera', current);
      else if (source === 'replace' && local)
        local = stage(scope, local.file, current, local.source);
      if (!local || signal.aborted) return;
      setDraft(local);
      setConflict(false);
      const result = await sendPhoto(sync.run, target, local, signal, setDraft);
      if (signal.aborted) return;
      await sync.refresh(result.version);
    } catch (e) {
      if (signal.aborted) return;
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
    if (session.current?.signal.aborted || sending.current) return;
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
  const pending = photos.some(
    (p) => p.slot === target.slot && p.status === 'pending' && p.request !== draft?.request
  );
  return (
    <Card>
      <Heading>{title}</Heading>
      {current ? (
        <KeptPhoto
          key={current.id}
          sync={sync}
          photo={current}
          submit={change.submit}
          label={paired ? undefined : title}
          disabled={busy || !!draft || editing}
        />
      ) : null}
      {error ? <Copy>{error}</Copy> : null}
      {change.error ? <Copy>{change.error}</Copy> : null}
      {confirmed && change.error ? (
        <Button title="Clear confirmed change" onPress={clearChange} />
      ) : null}
      {change.loading && change.error ? (
        <Button title="Retry local change" onPress={change.retry} />
      ) : null}
      {edit && !confirmed ? (
        <>
          <Copy>
            {edit.caption === null
              ? 'Removal requested on this phone.'
              : 'Caption on this phone: ' + (edit.caption || 'None')}
          </Copy>
          {matches ? (
            <Button
              title="Retry photo change"
              loading={change.busy}
              onPress={() => change.submit(edit)}
            />
          ) : (
            <Copy>The scrapbook has changed. Check the latest photo before continuing.</Copy>
          )}
          <Button title="Keep latest photo" disabled={change.busy} onPress={change.discard} />
        </>
      ) : null}
      {pending ? (
        <Copy muted>An upload is still unconfirmed. The draft may be on another phone.</Copy>
      ) : null}
      {!loaded && error ? (
        <Button title="Retry local photo" onPress={() => reload((v) => v + 1)} />
      ) : null}
      {draft && !received ? (
        <View style={styles.group}>
          {sync.visible !== false ? (
            <Image
              source={{ uri: draft.file.uri }}
              style={styles.photo}
              resizeMode="contain"
              accessibilityLabel="Local photo draft"
            />
          ) : null}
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
            title={current ? 'Retake photo' : paired ? 'Take our new photo' : 'Take photo'}
            disabled={busy || editing}
            onPress={() => save('camera')}
          />
          <Button
            icon="image"
            title={current ? 'Choose replacement' : 'Choose photo'}
            disabled={busy || editing}
            onPress={() => save('library')}
          />
        </View>
      ) : null}
      {action?.(!!current || !!draft)}
      {onContinue && !current ? (
        <Button title="Continue without photo" onPress={onContinue} />
      ) : null}
    </Card>
  );
}
