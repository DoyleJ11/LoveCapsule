import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  type ImageProps,
  useWindowDimensions,
  View,
} from 'react-native';

import type { AdventurePhoto, PhotoTarget } from '../../types/adventure';
import { Conflict, Denied, removePhoto, sharedBook, sign } from './api';
import { Button, Copy, Heading, Pair, Notice, styles, useColors, useStacked, Glyph } from './cards';
import { type LocalPhoto, capture, restore, sendPhoto, stage } from './photo';
import { PhotoMemoryContext } from './photoMemory';
import { usePending, type Sync } from './usePending';

// Use the existing download to size the frame. The image stays fully visible
// even before we know its dimensions, or if the decoder omits them.
function PhotoImage({ style, ...props }: ImageProps) {
  const { height } = useWindowDimensions();
  const [ratio, setRatio] = useState(4 / 3);
  const maxHeight = Math.min(height * 0.42, 430);
  return (
    <Image
      {...props}
      resizeMode="contain"
      style={
        style ?? [
          styles.frame,
          { alignSelf: 'center', aspectRatio: ratio, maxHeight, maxWidth: maxHeight * ratio },
        ]
      }
      onLoad={
        style
          ? undefined
          : ({ nativeEvent: { source } }) => {
              if (source.width > 0 && source.height > 0) setRatio(source.width / source.height);
            }
      }
    />
  );
}

type PhotoProps = {
  thumbnail?: boolean;
  print?: boolean;
  height?: number;
  sync: Sync;
  id: string;
  label: string;
};
export function PrivatePhoto(props: PhotoProps) {
  if (props.sync.visible === false) return null;
  return <AuthorizedPhoto key={props.sync.scope + '.' + props.id} {...props} />;
}

function AuthorizedPhoto({ sync, id, label, height, print, thumbnail }: PhotoProps) {
  const c = useColors();
  const memory = useContext(PhotoMemoryContext);
  const [warm] = useState(() => memory?.get(sync.run, id));
  const [uri, setUri] = useState(warm?.uri);
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const { run, deny } = sync;
  useLayoutEffect(() => {
    if (warm && !attempt) return;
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
  }, [run, id, attempt, deny, warm]);

  // A find is already a button. Its editor owns retries if the thumbnail fails.
  if (thumbnail && (!uri || failed))
    return (
      <View style={styles.huntThumbnail}>
        <Glyph name="image" size={24} />
      </View>
    );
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
        <PhotoImage
          accessibilityLabel={label}
          source={{
            uri,
            cache: 'reload',
            headers: { 'Cache-Control': 'no-store' },
          }}
          style={
            thumbnail
              ? styles.huntThumbnail
              : height
                ? [styles.frame, { height }, print && styles.printPhoto]
                : undefined
          }
          onError={() => {
            if (!attempt && warm) {
              setUri(undefined);
              retry(1);
            } else setFailed(true);
          }}
        />
      ) : (
        <View
          style={[
            styles.frame,
            styles.photoLoading,
            height ? { height } : { aspectRatio: 4 / 3 },
            print && styles.printPhoto,
          ]}
        >
          <ActivityIndicator accessibilityLabel="Opening photo" color={c.primaryAction} />
        </View>
      )}
    </>
  );
}

// Older removal requests used a null caption. A text edit must never become a deletion.
type PhotoRemoval = Pick<AdventurePhoto, 'id' | 'version'> &
  ({ remove: true } | { caption: string | null });

function KeptPhoto({
  sync,
  photo,
  disabled,
  label,
  submit,
  tools,
}: {
  tools: ReactNode;
  sync: Sync;
  photo: AdventurePhoto;
  disabled: boolean;
  label?: string;
  submit: (edit: PhotoRemoval) => Promise<void>;
}) {
  const [removing, review] = useState<number>();
  if (removing !== undefined)
    return (
      <View style={styles.middle}>
        <PrivatePhoto sync={sync} label={label ?? 'Selected photo'} id={photo.id} />
        <Heading center>Remove this photo?</Heading>
        <Copy center>
          This removes the scrapbook copy for both of you. The photo in your phone’s library stays
          there.
        </Copy>
        {removing !== photo.version ? (
          <Notice warning>The photo changed. Cancel and review the latest version.</Notice>
        ) : null}
        <Button
          variant="destructive"
          title="Remove from scrapbook"
          icon="trash"
          disabled={disabled || removing !== photo.version}
          onPress={() => {
            void submit({ id: photo.id, version: photo.version, remove: true });
            review(undefined);
          }}
        />
        <Button quiet title="Cancel" onPress={() => review(undefined)} />
      </View>
    );
  return (
    <View style={styles.group}>
      {label ? <PrivatePhoto sync={sync} id={photo.id} label={label} /> : null}
      {tools}
      <Button
        variant="destructive"
        icon="trash"
        title="Remove photo"
        disabled={disabled}
        onPress={() => review(photo.version)}
      />
    </View>
  );
}

type CardProps = {
  sync: Sync;
  photos?: AdventurePhoto[];
  target: PhotoTarget;
  title: string;
  comparison?: ReactNode;
  inline?: boolean;
  note?: ReactNode;
  action?: (hasPhoto: boolean) => ReactNode;
  centerStep?: boolean;
  bookPhoto?: boolean;
};

export function PhotoCard(props: CardProps) {
  if (!sharedBook(props.sync.run)) return <EditablePhoto {...props} />;
  const { sync, target, photos, title, comparison, bookPhoto } = props;
  const saved = photos?.find((p) => p.slot === target.slot && p.status === 'current');
  return (
    <View style={bookPhoto ? styles.middle : styles.group}>
      {comparison}
      {!comparison ? (
        saved ? (
          <PrivatePhoto sync={sync} id={saved.id} label={title} />
        ) : (
          <EmptyPhoto label="No saved photo yet" height={bookPhoto ? 300 : undefined} />
        )
      ) : null}
    </View>
  );
}

export function EmptyPhoto({
  label,
  height = 220,
  print,
}: {
  label: string;
  height?: number;
  print?: boolean;
}) {
  const c = useColors();
  return (
    <View
      style={[
        styles.empty,
        print && styles.printPhoto,
        {
          minHeight: height,
          backgroundColor: c.surfaceSecondary,
          borderColor: c.border,
        },
      ]}
    >
      <Glyph name="camera" size={21} />
      <Copy center muted>
        {label}
      </Copy>
    </View>
  );
}
function EditablePhoto({
  sync,
  photos = [],
  target,
  title,
  comparison,
  inline,
  note,
  action,
  centerStep,
  bookPhoto,
}: CardProps) {
  const current = photos.find((p) => p.status === 'current' && p.slot === target.slot);
  const [expanded, expand] = useState(false);
  const stack = useStacked();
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
  const change = usePending<PhotoRemoval>({ ...sync, scope }, 'edit', (edit) =>
    removePhoto(sync.run, edit)
  );
  const edit = change.pending;
  const removal = edit && ('remove' in edit ? edit.remove === true : edit.caption === null);
  const matches = removal && current?.id === edit.id && current.version === edit.version;
  const confirmed = removal && !current;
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
            : e instanceof Error && e.message === 'Permission'
              ? 'Camera access is off. Allow it in Settings or choose a photo instead.'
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
  const paired = !!comparison;
  const captureButtons = (
    <Pair>
      <Button
        style={stack ? undefined : styles.half}
        icon="camera"
        variant={!current && target.chapter !== 'white-rock' ? 'primary' : 'secondary'}
        title={current ? 'Retake photo' : 'Take photo'}
        disabled={busy || editing}
        onPress={() => save('camera')}
      />
      <Button
        style={stack ? undefined : styles.half}
        icon="image"
        title={current ? 'Choose image' : 'Choose photo'}
        disabled={busy || editing}
        onPress={() => save('library')}
      />
    </Pair>
  );
  const editor = expanded || inline || !!edit || !!draft;
  const dinner = target.chapter === 'dinner';
  const photoStep = !!centerStep && !current && !editor;
  const spaActivity = target.chapter === 'head-spa' && !!action;
  const message =
    note && (!editor || !current) ? (
      <View style={[action ? styles.activityNote : styles.middle, spaActivity && styles.spaNote]}>
        {note}
      </View>
    ) : null;
  return (
    <View
      style={[
        dinner
          ? styles.group
          : photoStep
            ? styles.photoStep
            : bookPhoto && !editor
              ? styles.middle
              : styles.story,
        spaActivity && !stack && styles.spaActivity,
      ]}
    >
      {!draft && !edit ? comparison : null}
      {target.chapter === 'white-rock' && !current ? (
        <Heading small={!photoStep}>{title}</Heading>
      ) : null}
      {current && !editor && !paired ? (
        <PrivatePhoto sync={sync} label={title} id={current.id} />
      ) : null}
      {current && editor && !draft && !edit ? (
        <KeptPhoto
          key={current.id}
          sync={sync}
          photo={current}
          submit={change.submit}
          label={paired ? undefined : title}
          disabled={busy || editing}
          tools={captureButtons}
        />
      ) : null}
      {current && draft ? (
        <Pair>
          <View style={stack ? styles.group : styles.half}>
            <PrivatePhoto
              sync={sync}
              label={paired ? 'Our new rink photo' : title}
              id={current.id}
            />
            <Copy muted>Saved copy</Copy>
          </View>
          <View style={stack ? styles.group : styles.half}>
            {sync.visible !== false ? (
              <PhotoImage
                accessibilityLabel="Local photo draft"
                source={{ uri: draft.file.uri }}
                key={draft.file.uri}
              />
            ) : null}
            <Copy muted>New draft</Copy>
          </View>
        </Pair>
      ) : null}
      {expanded && !inline && !draft && !edit && current ? (
        <Button quiet title="Close editor" onPress={() => expand(false)} />
      ) : null}
      {current && !editor ? (
        <Button
          title="Edit photo"
          quiet
          compact
          style={styles.editLink}
          icon="pencil"
          onPress={() => expand(true)}
        />
      ) : null}
      {error ? <Notice warning>{error}</Notice> : null}
      {change.error ? <Notice warning>{change.error}</Notice> : null}
      {confirmed && change.error ? (
        <Button title="Clear confirmed change" onPress={clearChange} />
      ) : null}
      {change.loading && change.error ? (
        <Button title="Retry local change" onPress={change.retry} />
      ) : null}
      {edit && !confirmed ? (
        <>
          {current ? <PrivatePhoto sync={sync} id={current.id} label={title} /> : null}
          <Copy>
            {removal
              ? 'Removal requested on this phone.'
              : 'An earlier edit can no longer be applied.'}
          </Copy>
          {matches ? (
            <Button
              title="Retry photo change"
              loading={change.busy}
              onPress={() => change.submit(edit)}
            />
          ) : removal ? (
            <Copy>The scrapbook has changed. Check the latest photo before continuing.</Copy>
          ) : null}
          <Button title="Keep latest photo" disabled={change.busy} onPress={change.discard} />
        </>
      ) : null}
      {pending ? (
        <>
          <EmptyPhoto label="Upload pending" />
          <Notice>An upload is still unconfirmed. The draft may be on another phone.</Notice>
        </>
      ) : null}
      {!loaded && error ? (
        <Button title="Retry local photo" onPress={() => reload((v) => v + 1)} />
      ) : null}
      {draft && !received ? (
        <View style={styles.group}>
          {!current && sync.visible !== false ? (
            <PhotoImage
              source={{ uri: draft.file.uri }}
              key={draft.file.uri}
              accessibilityLabel="Local photo draft"
            />
          ) : null}
          {stale ? <Heading>Review this upload</Heading> : null}
          <Notice warning={!!stale}>
            {stale
              ? 'The request expired or the scrapbook changed. Review before replacing the saved photo.'
              : current
                ? 'Your saved photo is still in the scrapbook. The new draft is on this phone only.'
                : 'Saved on this phone · Waiting to sync'}
          </Notice>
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
                    {
                      text: 'Use this photo',
                      onPress: () => void save('replace'),
                    },
                  ]
                )
              }
            />
          ) : (
            <Button
              icon="refresh"
              variant="primary"
              title="Retry upload"
              loading={busy}
              onPress={() => save('retry')}
            />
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
      ) : loaded && !received && !current ? (
        <>
          {!pending && !paired ? (
            <EmptyPhoto label="Add photo" height={bookPhoto ? 300 : 248} />
          ) : null}
          {!pending ? captureButtons : null}
        </>
      ) : null}
      {message}
      {action?.(!!current)}
    </View>
  );
}
