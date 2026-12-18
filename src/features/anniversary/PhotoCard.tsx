import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Image, Pressable, TextInput, View } from 'react-native';

import type { AdventurePhoto, PhotoTarget } from '../../types/adventure';
import { Conflict, Denied, editPhoto, sharedBook, sign } from './api';
import {
  Button,
  Copy,
  Heading,
  Label,
  Pair,
  Notice,
  styles,
  useColors,
  useStacked,
  Glyph,
} from './cards';
import { type LocalPhoto, capture, restore, sendPhoto, stage } from './photo';
import { usePending, type Sync } from './usePending';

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
        <Image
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
                : styles.photo
          }
          resizeMode={thumbnail || height ? 'cover' : 'contain'}
          onError={() => setFailed(true)}
        />
      ) : (
        <Copy>Opening photo…</Copy>
      )}
    </>
  );
}

type PhotoEdit = Pick<AdventurePhoto, 'id' | 'version'> & {
  caption: string | null;
};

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
  submit: (edit: PhotoEdit, stored: () => void) => Promise<void>;
}) {
  const colors = useColors();
  const [input, setInput] = useState<{ text: string; version: number }>();
  const [removing, review] = useState<number>();
  const caption = input?.text ?? photo.caption;
  const stale = !!input && input.version !== photo.version;
  function edit(value: string | null) {
    if (disabled || stale) return;
    void submit({ id: photo.id, version: photo.version, caption: value }, () =>
      setInput(undefined)
    );
  }
  if (removing !== undefined)
    return (
      <View style={styles.middle}>
        <PrivatePhoto sync={sync} label={label ?? 'Selected photo'} id={photo.id} />
        <Heading center>Remove this photo?</Heading>
        <Copy center>
          This removes the scrapbook copy and caption for both of you. The photo in your phone’s
          library stays there.
        </Copy>
        {removing !== photo.version ? (
          <Notice warning>The photo changed. Cancel and review the latest version.</Notice>
        ) : null}
        <Button
          variant="destructive"
          title="Remove from scrapbook"
          icon="trash"
          disabled={disabled || stale || removing !== photo.version}
          onPress={() => {
            edit(null);
            review(undefined);
          }}
        />
        <Button quiet title="Cancel" onPress={() => review(undefined)} />
      </View>
    );
  return (
    <View style={styles.group}>
      {label && !stale ? (
        <PrivatePhoto sync={sync} id={photo.id} height={215} label={label} />
      ) : null}
      <Label>Caption</Label>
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
        scrollEnabled={false}
        style={[
          styles.input,
          {
            backgroundColor: colors.surface,
            color: colors.text,
            borderColor: colors.border,
          },
        ]}
      />
      {stale ? (
        <>
          <Heading>A newer caption arrived</Heading>
          <Notice warning>
            Caption changed elsewhere. Latest caption: {photo.caption || 'None'}
          </Notice>
          <Label>Your edit on this phone</Label>
          <Copy>{caption || 'None'}</Copy>
          <Button title="Use latest caption" onPress={() => setInput(undefined)} />
        </>
      ) : (
        <>
          <Button
            variant="primary"
            title="Save caption"
            disabled={disabled || caption === photo.caption}
            onPress={() => edit(caption)}
          />
          {tools}
        </>
      )}
      <Button
        quiet
        icon="trash"
        title="Remove photo"
        disabled={disabled || stale}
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
  onContinue?: () => void;
};

export function PhotoCard(props: CardProps) {
  if (!sharedBook(props.sync.run)) return <EditablePhoto {...props} />;
  const { sync, target, photos, title, comparison, note } = props;
  const saved = photos?.find((p) => p.slot === target.slot && p.status === 'current');
  return (
    <View style={styles.group}>
      {comparison}
      {saved ? (
        <>
          {!comparison ? (
            <PrivatePhoto
              sync={sync}
              id={saved.id}
              label={title}
              height={target.chapter === 'dinner' ? 164 : 280}
            />
          ) : null}
          {saved.caption ? <Copy>{saved.caption}</Copy> : null}
        </>
      ) : !comparison ? (
        <EmptyPhoto label="No saved photo yet" />
      ) : null}
      {note}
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
function DinnerCaption({ caption, onEdit }: { caption: string; onEdit: () => void }) {
  const colors = useColors();
  const stack = useStacked();
  return (
    <View style={styles.dinnerCaption}>
      <Pressable
        onPress={onEdit}
        accessibilityRole="button"
        accessibilityLabel="Edit photo"
        style={[styles.dinnerEdit, !stack && styles.dinnerAction]}
      >
        <Glyph name="pencil" size={13} />
        <Copy style={{ ...styles.dinnerEditText, color: colors.link }}>Edit photo</Copy>
      </Pressable>
      {caption ? (
        <Copy muted center style={stack ? styles.flex : styles.dinnerCaptionText}>
          {caption}
        </Copy>
      ) : null}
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
  onContinue,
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
        title={current ? 'Choose replacement' : 'Choose photo'}
        disabled={busy || editing}
        onPress={() => save('library')}
      />
    </Pair>
  );
  const editor = expanded || inline || !!edit || !!draft;
  const dinner = target.chapter === 'dinner';
  const photoStep = !!onContinue && !current && !editor;
  const message = note ? (
    <View style={paired && action ? styles.rinkNote : styles.middle}>{note}</View>
  ) : null;
  return (
    <View style={dinner ? styles.group : photoStep ? styles.photoStep : styles.story}>
      {!draft && !edit ? comparison : null}
      {target.chapter === 'white-rock' && !current ? (
        <Heading small={!photoStep}>{title}</Heading>
      ) : null}
      {current && !editor ? (
        <>
          {!paired ? (
            <PrivatePhoto
              sync={sync}
              label={title}
              id={current.id}
              height={target.chapter === 'dinner' ? 164 : 280}
            />
          ) : null}
          {dinner ? (
            <DinnerCaption caption={current.caption} onEdit={() => expand(true)} />
          ) : current.caption ? (
            <Copy center muted>
              {current.caption}
            </Copy>
          ) : null}
        </>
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
            <Copy>{current.caption}</Copy>
          </View>
          <View style={stack ? styles.group : styles.half}>
            {sync.visible !== false ? (
              <Image
                accessibilityLabel="Local photo draft"
                source={{ uri: draft.file.uri }}
                style={styles.photo}
              />
            ) : null}
            <Copy muted>New draft</Copy>
          </View>
        </Pair>
      ) : null}
      {current && !editor ? message : null}
      {expanded && !inline && !draft && !edit && current ? (
        <Button quiet title="Close editor" onPress={() => expand(false)} />
      ) : null}
      {current && !editor && !dinner ? (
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
          {current ? (
            <>
              <PrivatePhoto sync={sync} id={current.id} label={title} />
              <Copy>Latest caption: {current.caption || 'None'}</Copy>
            </>
          ) : null}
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
            <Image
              source={{ uri: draft.file.uri }}
              style={styles.photo}
              resizeMode="contain"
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
            <EmptyPhoto label="Add photo" height={target.chapter === 'dinner' ? 164 : 248} />
          ) : null}
          {message}
          {!pending ? (
            photoStep ? (
              captureButtons
            ) : (
              <View style={styles.bottom}>{captureButtons}</View>
            )
          ) : null}
        </>
      ) : null}
      {action ? (
        <View style={current && !editor ? styles.bottom : styles.group}>
          {action(!!current || !!draft)}
        </View>
      ) : null}
      {onContinue && !current ? (
        <Button quiet title="Continue without photo" onPress={onContinue} />
      ) : null}
    </View>
  );
}
