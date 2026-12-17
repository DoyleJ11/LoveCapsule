import { useCallback, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import type { Discovery, AdventureChapter } from '../../types/adventure';
import { Denied, LocationError, read, sharedBook, visit, type Visit } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { PhotoCard } from './PhotoCard';
import { Memories } from './Memories';
import { RevealNote } from './RevealNote';
import { Player } from './Player';
import { Quiz } from './Quiz';
import { useProgress } from './useProgress';
import { Stops } from './StopList';
import { progress, titles } from './stops';

import { BookIndex, MemoryHeader, QuizMemory, memoryTime } from './Scrapbook';

type Props = {
  owner: string;
  run: Discovery;
  chapterId?: AdventureChapter;
  startInBook?: boolean;
  open: (id: AdventureChapter, book: boolean) => void;
  back: () => void;
};
export function Journey({ owner, run, chapterId, startInBook, open, back }: Props) {
  const colors = useColors();
  const load = useCallback((signal: AbortSignal) => read(run, chapterId, signal), [run, chapterId]);
  const { status, offline, locked, lastSync, refresh, deny, focused, active } = useProgress(load);
  const chapter = chapterId ? status?.chapters?.[chapterId] : undefined;
  const shared = sharedBook(run);
  // An earlier switch to the map must not override a newly opened finale.
  const defaultBook = chapterId ? !!startInBook : !!status?.scrapbook;
  const [choice, setChoice] = useState<{ book: boolean; defaultBook: boolean }>();
  const book = shared || (choice?.defaultBook === defaultBook ? choice.book : defaultBook);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState<Visit['action']>();
  const [error, setError] = useState('');
  const working = useRef(false);
  const [opening, setOpening] = useState(false);
  const scroll = useRef<ScrollView>(null);
  function toggle(next: boolean) {
    setChoice({ book: next, defaultBook });
    setLater(false);
    setError('');
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function act(intent: Visit) {
    if (working.current) return;
    working.current = true;
    if (intent.action === 'open') setOpening(true);
    setBusy(intent.action);
    setError('');
    try {
      const receipt = await visit(run, chapterId, intent);
      await refresh(receipt.version);
      if (intent.action === 'done' || (intent.action === 'open' && finale)) toggle(true);
    } catch (e) {
      if (e instanceof Denied) deny();
      else
        setError(
          e instanceof LocationError
            ? e.message
            : intent.action === 'arrive'
              ? 'Couldn’t confirm arrival. Check the selected stop and location signal, then retry or ask for a manual unlock.'
              : 'Couldn’t confirm the change. Refresh or try again.'
        );
    } finally {
      working.current = false;
      setBusy(undefined);
    }
  }
  const scope = [run.mode, owner, status?.event, run.run, chapterId].join('.');
  const sync = { scope, run, refresh, deny, visible: focused && active };
  const revealed = chapter?.openedAt && chapter.video ? chapter.reveal : undefined;
  const finale = chapterId === 'dinner';
  const bypass = !!status?.gpsBypass && chapterId !== 'dinner';
  return (
    <ScrollView
      ref={scroll}
      style={[styles.screen, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.nav}>
        <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
          {run.mode === 'preview' ? 'PREVIEW · ' : ''}DEC 20, 2026
        </Text>
        <Button title="Refresh" icon="refresh" compact onPress={() => refresh()} />
      </View>
      {offline ? (
        <Copy>
          Can’t refresh right now.{' '}
          {lastSync
            ? 'Last checked ' + lastSync.toLocaleTimeString() + '.'
            : 'Reconnect and try again.'}
        </Copy>
      ) : null}
      {error ? <Copy>{error}</Copy> : null}
      {!status ? (
        <Copy>
          {locked
            ? 'This stop isn’t available.'
            : offline
              ? 'Waiting for a connection.'
              : 'Checking access…'}
        </Copy>
      ) : shared && !status.beganAt ? (
        <Card>
          <Heading>Our scrapbook</Heading>
          <Copy>Memories will appear once your partner begins the adventure.</Copy>
        </Card>
      ) : !status.beganAt ? (
        <Card>
          <Heading>Our anniversary</Heading>
          <Copy>{status.intro}</Copy>
          <Copy muted>
            Follow the numbers or choose your own order. You can come back to your memories anytime.
          </Copy>
          <Button
            title="Begin"
            variant="primary"
            loading={!!busy}
            onPress={() => act({ action: 'begin' })}
          />
        </Card>
      ) : status.chapters ? (
        <>
          <View style={styles.nav}>
            {chapterId ? <Button title="All stops" icon="arrow-left" onPress={back} /> : null}
            {shared ? (
              <Copy muted>Shared scrapbook · View only</Copy>
            ) : (
              <Button
                title={book ? (chapterId ? 'Visit chapter' : 'Adventure') : 'Scrapbook'}
                icon={book ? 'map' : 'book'}
                onPress={() => toggle(!book)}
              />
            )}
          </View>
          {!chapterId ? (
            book ? (
              <BookIndex chapters={status.chapters} shared={shared} open={(id) => open(id, true)} />
            ) : (
              <Stops chapters={status.chapters} open={(id) => open(id, false)} />
            )
          ) : !chapter ? (
            <Copy>This stop isn’t available. Refresh to try again.</Copy>
          ) : (
            <>
              {book ? (
                <MemoryHeader id={chapterId} chapter={chapter} shared={shared} />
              ) : (
                <Card>
                  <Heading>
                    {chapter.order} · {titles[chapterId]}
                  </Heading>
                  <Copy muted>{progress(chapter)}</Copy>
                  {chapter.completion ? (
                    <Copy>Completed · {memoryTime(chapter.completion.at)}</Copy>
                  ) : null}
                  {chapter.message ? <Copy>{chapter.message}</Copy> : null}
                  {!chapter.location && !(finale && chapter.canOpen) ? (
                    <View style={styles.group}>
                      <Copy>
                        {bypass
                          ? 'You can check in without location.'
                          : chapterId === 'dinner'
                            ? 'Check in at dinner or return at 8:15 PM Vancouver time on December 20. You can open the finale then, even without location access.'
                            : 'Check your location once at this stop. We won’t track your walk.'}
                      </Copy>
                      <Button
                        title="Check arrival"
                        variant="primary"
                        disabled={!!busy}
                        loading={busy === 'arrive'}
                        onPress={() =>
                          act({
                            action: 'arrive',
                            radius: bypass ? undefined : chapter.pin.radiusM,
                          })
                        }
                      />
                    </View>
                  ) : null}
                </Card>
              )}
              {chapterId === 'white-rock' && chapter.questions ? (
                book ? (
                  <QuizMemory chapter={chapter} shared={shared} />
                ) : (
                  <Quiz sync={sync} chapter={chapter} />
                )
              ) : null}
              {chapterId === 'white-rock' && chapter.photos && (book || !later) ? (
                <PhotoCard
                  sync={sync}
                  photos={chapter.photos}
                  title="A photo by the water"
                  target={{ chapter: 'white-rock', slot: 'memory' }}
                  onContinue={book ? undefined : () => setLater(true)}
                />
              ) : null}
              {!book && later ? (
                <Button title="Add or retry photo" onPress={() => setLater(false)} />
              ) : null}
              {chapterId !== 'white-rock' && !finale && chapter.photos ? (
                <Memories sync={sync} id={chapterId} chapter={chapter} book={book} />
              ) : null}
              {chapter.canOpen && (!shared || revealed) && chapterId !== 'head-spa' ? (
                <Card>
                  {revealed ? (
                    <RevealNote animate={opening}>
                      <Heading>
                        {finale && book
                          ? 'One last thing…'
                          : revealed.sender
                            ? 'From ' + revealed.sender
                            : 'A message for you'}
                      </Heading>
                      {finale && book && revealed.sender ? (
                        <Copy muted>From {revealed.sender}</Copy>
                      ) : null}
                      {revealed.description ? <Copy>{revealed.description}</Copy> : null}
                      {finale && revealed.letter ? <Copy>{revealed.letter}</Copy> : null}
                    </RevealNote>
                  ) : (
                    <>
                      <Heading>A message for you</Heading>
                      <Button
                        title={finale ? 'Open my final capsule' : 'Open video'}
                        icon="gift"
                        variant="primary"
                        disabled={!!busy}
                        loading={busy === 'open'}
                        onPress={() => act({ action: 'open' })}
                      />
                    </>
                  )}
                </Card>
              ) : null}
              {focused && active && revealed ? (
                <Player key={revealed.id} run={run} id={revealed.id} deny={deny} />
              ) : null}
              {finale && (book || chapter.canOpen) && chapter.photos ? (
                <PhotoCard
                  sync={sync}
                  title="Dinner together"
                  photos={chapter.photos}
                  target={{ chapter: 'dinner', slot: 'memory' }}
                />
              ) : null}
              {!shared && chapter.canDone ? (
                <Button
                  title="Done"
                  variant="primary"
                  icon="check"
                  disabled={!!busy}
                  loading={busy === 'done'}
                  onPress={() => act({ action: 'done' })}
                />
              ) : null}
            </>
          )}
        </>
      ) : (
        <Copy>This stop isn’t available. Refresh to try again.</Copy>
      )}
    </ScrollView>
  );
}
