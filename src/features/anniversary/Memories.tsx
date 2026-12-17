import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Button } from '../../components/Button';
import type { AdventureChapter, AdventureVisit, PhotoTarget } from '../../types/adventure';
import { type Answer, sharedBook, visit } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { restore } from './photo';
import { PhotoCard, PrivatePhoto } from './PhotoCard';
import { usePending, type Sync } from './usePending';

type Props = { sync: Sync; chapter: AdventureVisit; book: boolean };
const layout = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  tile: { width: '48%', gap: 6 },
  empty: { alignItems: 'center', justifyContent: 'center' },
});
function saved(chapter: AdventureVisit, slot: string) {
  return chapter.photos?.find((p) => p.slot === slot && p.status === 'current');
}

// A participant confirms the activity independently of the upload receipt.
// A replacement or later edit must never submit a second, different answer.
function Attest({
  sync,
  target,
  hasPhoto,
  answered,
}: {
  sync: Sync;
  target: PhotoTarget;
  hasPhoto: boolean;
  answered: boolean;
}) {
  const { chapter, slot } = target;
  const hunt = chapter === 'granville';
  const draft = usePending<Answer>(
    { ...sync, scope: sync.scope + '.' + slot },
    'answer',
    (answer) => visit(sync.run, chapter, { action: 'answer', answer })
  );
  const pending = draft.pending;
  const option = chapter === 'head-spa' ? 'finish' : hasPhoto ? 'photo' : 'manual';
  const label = hunt
    ? hasPhoto
      ? 'Mark done with photo'
      : 'Mark done without photo'
    : chapter === 'head-spa' || hasPhoto
      ? 'Continue'
      : 'Continue without photo';
  if (draft.loading && draft.error)
    return <Button title="Retry local activity" onPress={draft.retry} />;
  if (pending)
    return (
      <View style={styles.group}>
        {draft.error ? <Copy>{draft.error}</Copy> : null}
        {answered ? (
          <Button title="Keep saved result" disabled={draft.busy} onPress={draft.discard} />
        ) : (
          <Button
            title="Retry activity"
            loading={draft.busy}
            onPress={() => draft.submit(pending)}
          />
        )}
      </View>
    );
  if (answered) return <Copy muted>Marked done</Copy>;
  return (
    <>
      {draft.error ? <Copy>{draft.error}</Copy> : null}
      <Button
        title={label}
        variant="primary"
        disabled={draft.loading || draft.busy}
        onPress={() => draft.submit({ question: hunt ? slot : 'visit', option })}
      />
    </>
  );
}

// A failed upload can leave a local file without ever reaching the server.
// Recheck it when the collage opens or the participant closes the editor.
function SlotStatus({
  scope,
  chapter,
  slot,
}: {
  scope: string;
  chapter: AdventureVisit;
  slot: string;
}) {
  const [local] = useState(() => {
    try {
      return restore(scope + '.' + slot)?.request;
    } catch {
      return null;
    }
  });
  const current = saved(chapter, slot);
  if (local === null) return <Copy muted>Check the draft on this phone</Copy>;
  if (local && local !== current?.request)
    return <Copy muted>Waiting to upload from this phone</Copy>;
  if (chapter.photos?.some((p) => p.slot === slot && p.status === 'pending'))
    return <Copy muted>Upload pending</Copy>;
  return current ? null : <Copy muted>No saved photo yet</Copy>;
}

function Hunt({ sync, chapter, book }: Props) {
  const colors = useColors();
  const { prompts = [], responses = {} } = chapter;
  const [editing, edit] = useState<string>();
  const count = prompts.filter((p) => responses[p.id]).length;
  const shared = sharedBook(sync.run);
  const collage = book || !chapter.location || count === 4 || chapter.activity === 'skipped';
  return (
    <>
      <Card>
        <Heading>Granville photo hunt</Heading>
        <Copy>{count} of 4 marked done</Copy>
        <Copy muted>
          {book
            ? 'Each find keeps its own place, even without a photo.'
            : 'Nothing to buy. Mark each find yourself. You can add or change photos later.'}
        </Copy>
        {collage ? (
          <View style={layout.grid}>
            {prompts.map(({ id, text }) => {
              const photo = saved(chapter, id);
              return (
                <View key={id} style={layout.tile}>
                  <Copy>{text}</Copy>
                  {photo ? (
                    <PrivatePhoto key={photo.id} sync={sync} id={photo.id} label={text} />
                  ) : book ? (
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      style={[
                        styles.photo,
                        layout.empty,
                        { backgroundColor: colors.surfaceSecondary },
                      ]}
                    >
                      <FontAwesome name="camera" size={22} color={colors.textSecondary} />
                    </View>
                  ) : null}
                  {book ? (
                    <Copy muted>
                      {responses[id]
                        ? 'Marked done'
                        : chapter.activity === 'skipped'
                          ? 'Skipped'
                          : 'Still open'}
                    </Copy>
                  ) : null}
                  {shared && !photo ? <Copy muted>No saved photo yet</Copy> : null}
                  {!shared && editing !== id ? (
                    <SlotStatus scope={sync.scope} chapter={chapter} slot={id} />
                  ) : null}
                  {photo?.caption ? <Copy>{photo.caption}</Copy> : null}
                  {!shared ? (
                    <Button
                      accessibilityLabel={
                        (editing === id ? 'Close' : photo ? 'Edit photo' : 'Add or retry photo') +
                        ' · ' +
                        text
                      }
                      compact
                      title={editing === id ? 'Close' : photo ? 'Edit photo' : 'Add or retry photo'}
                      onPress={() => edit(editing === id ? undefined : id)}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
      </Card>
      {prompts.map(({ id, text }) => {
        if (shared || (collage && editing !== id)) return null;
        const target = { chapter: 'granville', slot: id } as const;
        return (
          <PhotoCard
            key={id}
            sync={sync}
            title={text}
            target={target}
            photos={chapter.photos}
            action={
              !collage
                ? (hasPhoto) => (
                    <Attest
                      sync={sync}
                      target={target}
                      hasPhoto={hasPhoto}
                      answered={!!responses[id]}
                    />
                  )
                : undefined
            }
          />
        );
      })}
    </>
  );
}

export function Memories({
  sync,
  chapter,
  id,
  book,
}: Props & {
  id: Exclude<AdventureChapter, 'white-rock' | 'dinner'>;
}) {
  if (id === 'granville') return <Hunt sync={sync} chapter={chapter} book={book} />;
  const target = { chapter: id, slot: 'memory' };
  const current = saved(chapter, 'memory');
  const robson = id === 'robson';
  const title = robson
    ? book
      ? 'Our rink photo'
      : 'Recreate our photo'
    : id === 'head-spa'
      ? 'A moment to ourselves'
      : book
        ? 'At the gallery'
        : 'A photo together';
  const canAnswer =
    !book &&
    !!chapter.location &&
    chapter.activity !== 'skipped' &&
    chapter.activity !== 'completed';
  return (
    <>
      {robson ? (
        <Card>
          <Heading>Then & now</Heading>
          <View style={layout.grid}>
            <View style={layout.tile}>
              <Copy>Then</Copy>
              {chapter.original ? (
                <PrivatePhoto
                  key={chapter.original}
                  sync={sync}
                  id={chapter.original}
                  label={chapter.originalDescription ?? 'Our original photo at the outdoor rink'}
                />
              ) : (
                <Copy muted>Check in to see the original.</Copy>
              )}
            </View>
            <View style={layout.tile}>
              <Copy>Now</Copy>
              {current ? (
                <PrivatePhoto
                  key={current.id}
                  sync={sync}
                  id={current.id}
                  label="Our new rink photo"
                />
              ) : (
                <Copy muted>
                  {sharedBook(sync.run)
                    ? 'No new photo yet.'
                    : 'Add a new photo whenever you’re ready.'}
                </Copy>
              )}
            </View>
          </View>
        </Card>
      ) : null}
      <PhotoCard
        title={title}
        sync={sync}
        target={target}
        paired={robson}
        photos={chapter.photos}
        action={
          canAnswer
            ? (hasPhoto) => (
                <Attest sync={sync} target={target} hasPhoto={hasPhoto} answered={false} />
              )
            : undefined
        }
      />
    </>
  );
}
