import { useState, useEffect, useRef } from 'react';
import { View, Pressable, StyleSheet, useWindowDimensions } from 'react-native';

import type { AdventureChapter, AdventureVisit, PhotoTarget } from '../../types/adventure';
import { type Answer, sharedBook, visit } from './api';
import {
  Button,
  Notice,
  Copy,
  Heading,
  Note,
  Row,
  Label,
  Pair,
  styles,
  useColors,
  useStacked,
} from './cards';
import { restore } from './photo';
import { PhotoCard, PrivatePhoto, EmptyPhoto } from './PhotoCard';
import { usePending, type Sync } from './usePending';

type Props = {
  sync: Sync;
  chapter: AdventureVisit;
  book: boolean;
  find?: string;
  onFind: (id?: string) => void;
  onFinish: () => void;
};
const layout = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 16,
  },
  tile: { width: '48%' },
  print: {
    padding: 9,
    paddingBottom: 11,
    borderRadius: 4,
    gap: 8,
    shadowColor: '#291c15',
    shadowOpacity: 0.11,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },
  category: { gap: 4, justifyContent: 'center', flexGrow: 1 },
  printNote: { flexGrow: 1, justifyContent: 'center' },
  emptyNote: { marginTop: 24 },
  printTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  centerGrid: { flexGrow: 1, justifyContent: 'center' },
  choices: {
    gap: 20,
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: 20,
  },
  inset: {
    position: 'absolute',
    right: 10,
    bottom: 0,
    width: 114,
    borderRadius: 12,
    padding: 6,
    gap: 4,
    shadowColor: '#261A0D',
    shadowRadius: 9,
    shadowOpacity: 0.14,
    shadowOffset: { width: 0, height: 2 },
  },
  mounted: { height: 315 },
  full: { width: '100%', gap: 6 },
});
function saved(chapter: AdventureVisit, slot: string) {
  return chapter.photos?.find((p) => p.slot === slot && p.status === 'current');
}

// A replacement or later edit must never submit a second, different answer.
function Attest({
  sync,
  target,
  hasPhoto,
  answered,
  onFinish,
}: {
  onFinish?: () => void;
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
  const auto = hunt && hasPhoto && !answered;
  const attempted = useRef(false);
  const label = hunt
    ? 'Mark done without photo'
    : chapter === 'head-spa'
      ? 'Finish activity'
      : hasPhoto
        ? 'Continue'
        : 'Continue without photo';
  function submit(answer: Answer) {
    onFinish?.();
    void draft.submit(answer);
  }
  useEffect(() => {
    if (
      !auto ||
      sync.visible === false ||
      pending ||
      draft.loading ||
      draft.busy ||
      attempted.current
    )
      return;
    attempted.current = true;
    void draft.submit({ question: slot, option: 'photo' });
  }, [auto, sync.visible, pending, draft, slot]);
  if (draft.loading && draft.error)
    return <Button title="Retry local activity" onPress={draft.retry} />;
  if (auto && (draft.loading || draft.busy)) return null;
  if (pending)
    return (
      <View style={styles.group}>
        {draft.error ? (
          <Notice warning>{draft.error}</Notice>
        ) : (
          <Notice>This find is waiting for confirmation. Retry or come back later.</Notice>
        )}
        {answered ? (
          <Button title="Keep saved result" disabled={draft.busy} onPress={draft.discard} />
        ) : (
          <Button
            variant="primary"
            icon="refresh"
            title="Retry activity"
            loading={draft.busy}
            onPress={() => submit(pending)}
          />
        )}
      </View>
    );
  if (answered || (auto && !draft.error && !draft.receipt)) return null;
  return (
    <>
      {draft.error ? <Copy>{draft.error}</Copy> : null}
      <Button
        title={auto ? 'Retry activity' : label}
        variant={hasPhoto || hunt || chapter === 'head-spa' ? 'primary' : 'secondary'}
        disabled={draft.loading || draft.busy}
        onPress={() => submit({ question: hunt ? slot : 'visit', option })}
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
  return null;
}

function Hunt({ sync, chapter, book, find, onFind }: Omit<Props, 'onFinish'>) {
  const { prompts = [], responses = {} } = chapter;
  const { height } = useWindowDimensions();
  const printHeight = height >= 900 ? 122 : 98;
  const colors = useColors();
  const count = prompts.filter((p) => responses[p.id]).length;
  const shared = sharedBook(sync.run),
    stack = useStacked();
  const collage = book || !chapter.location || count === 4 || chapter.activity === 'skipped';
  const item = prompts.find((p) => p.id === find);
  // Keep the acknowledgement mounted as the editor opens/closes. A recovered upload
  // can arrive on the grid, even after the original editor has been dismissed.
  const uncounted =
    !collage && !shared && chapter.activity !== 'completed'
      ? prompts.find((p) => !responses[p.id] && saved(chapter, p.id))
      : undefined;
  const confirmPhoto = uncounted ? (
    <Attest
      key={'confirm-' + uncounted.id}
      target={{ chapter: 'granville', slot: uncounted.id }}
      sync={sync}
      hasPhoto
      answered={false}
    />
  ) : null;
  if (item && !shared) {
    const slot = item.id;
    const target = { chapter: 'granville' as const, slot };
    return (
      <>
        <View style={styles.group}>
          <Label>Find {prompts.indexOf(item) + 1} / Granville Island</Label>
          <Heading>{item.text}</Heading>
        </View>
        <PhotoCard
          key={'editor-' + slot}
          title={item.text}
          inline
          sync={sync}
          target={target}
          photos={chapter.photos}
        />
        {!collage && !saved(chapter, slot) ? (
          <Attest
            key={'manual-' + slot}
            sync={sync}
            target={target}
            hasPhoto={false}
            answered={!!responses[slot]}
          />
        ) : null}
        {confirmPhoto}
      </>
    );
  }
  return (
    <>
      {!collage ? (
        <View style={styles.group}>
          <Label>
            Granville Island / {count} of {prompts.length}
          </Label>
          <Heading large>The little things</Heading>
        </View>
      ) : !book ? (
        <Heading large>Granville Island</Heading>
      ) : null}
      <View style={!book ? layout.centerGrid : undefined}>
        <View style={collage ? layout.grid : layout.choices}>
          {prompts.map(({ id, text }, i) => {
            const photo = saved(chapter, id);
            if (!collage) {
              const found = !!responses[id];
              const subtitle = found
                ? photo
                  ? 'Done · Photo saved'
                  : 'Done · Add photo later'
                : photo
                  ? 'Photo saved'
                  : 'Find a photo';
              return (
                <Row
                  hunt
                  key={id}
                  title={text}
                  icon={found ? 'check' : i === 3 ? 'coffee' : i === 2 ? 'home' : 'camera'}
                  good={found}
                  art={
                    photo ? <PrivatePhoto thumbnail sync={sync} id={photo.id} label={text} /> : null
                  }
                  subtitle={subtitle}
                  onPress={() => onFind(id)}
                />
              );
            }
            const print = (
              <>
                {photo ? (
                  <PrivatePhoto
                    key={photo.id}
                    sync={sync}
                    id={photo.id}
                    label={text}
                    print
                    height={stack ? 210 : printHeight}
                  />
                ) : (
                  <EmptyPhoto
                    print
                    label={shared ? 'No photo' : 'Add photo'}
                    height={stack ? 210 : printHeight}
                  />
                )}
                <View style={layout.category}>
                  <Copy center style={layout.printTitle}>
                    {text}
                  </Copy>
                </View>
                {!shared ? <SlotStatus scope={sync.scope} chapter={chapter} slot={id} /> : null}
              </>
            );
            const style = [
              stack ? layout.full : layout.tile,
              layout.print,
              { backgroundColor: colors.surface },
            ];
            return shared ? (
              <View key={id} style={style}>
                {print}
              </View>
            ) : (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={(photo ? 'Edit photo' : 'Add photo') + ' · ' + text}
                style={({ pressed }) => [style, { opacity: pressed ? 0.75 : 1 }]}
                onPress={() => onFind(id)}
              >
                {print}
              </Pressable>
            );
          })}
        </View>
      </View>
      {confirmPhoto}
      {book && chapter.message ? (
        <View style={chapter.canOpen && chapter.openedAt ? layout.printNote : layout.emptyNote}>
          <Note large>{chapter.message}</Note>
        </View>
      ) : null}
    </>
  );
}
export function Memories({
  sync,
  chapter,
  id,
  book,
  find,
  onFind,
  onFinish,
}: Props & { id: Exclude<AdventureChapter, 'white-rock' | 'dinner'> }) {
  const c = useColors();
  const stack = useStacked();
  if (id === 'granville')
    return <Hunt sync={sync} chapter={chapter} book={book} find={find} onFind={onFind} />;
  const target = { chapter: id, slot: 'memory' };
  const current = saved(chapter, 'memory'),
    robson = id === 'robson',
    shared = sharedBook(sync.run);
  const canAnswer =
    !book &&
    !!chapter.location &&
    chapter.activity !== 'skipped' &&
    chapter.activity !== 'completed';
  const mounted = robson && book && !shared && !stack && current && chapter.original;
  const original = chapter.original ? (
    <PrivatePhoto
      sync={sync}
      id={chapter.original}
      label={chapter.originalDescription ?? 'Our original photo at the outdoor rink'}
      height={mounted ? 90 : 221}
    />
  ) : (
    <Copy muted>Check in to see the original.</Copy>
  );
  const now = current ? (
    <PrivatePhoto
      sync={sync}
      id={current.id}
      label="Our new rink photo"
      height={mounted ? 290 : 221}
    />
  ) : (
    <EmptyPhoto height={221} label={shared ? 'No new photo yet.' : 'Add photo'} />
  );
  const comparison = robson ? (
    mounted ? (
      <View style={layout.mounted}>
        {now}
        <View style={[layout.inset, { backgroundColor: c.surface }]}>
          {original}
          <Copy center muted>
            Then
          </Copy>
        </View>
      </View>
    ) : (
      <Pair>
        <View style={stack ? styles.group : styles.half}>
          {original}
          <Copy center>Then</Copy>
        </View>
        <View style={stack ? styles.group : styles.half}>
          {now}
          <Copy center>Now</Copy>
        </View>
      </Pair>
    )
  ) : null;
  return (
    <PhotoCard
      title={
        robson ? 'Our rink photo' : id === 'head-spa' ? 'A moment to ourselves' : 'At the gallery'
      }
      note={<Note large={!book}>{chapter.message}</Note>}
      sync={sync}
      target={target}
      comparison={comparison}
      photos={chapter.photos}
      action={
        canAnswer
          ? (hasPhoto) => (
              <Attest
                sync={sync}
                target={target}
                hasPhoto={hasPhoto}
                answered={false}
                onFinish={onFinish}
              />
            )
          : undefined
      }
    />
  );
}
