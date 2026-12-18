import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';

import type { Discovery, AdventureChapter } from '../../types/adventure';
import { Denied, LocationError, read, sharedBook, visit, type Visit } from './api';
import { Button, Copy, Heading, Label, Display, Note, Notice, Glyph, Page, styles } from './cards';
import { AccessNotice } from './AccessNotice';
import { PhotoCard } from './PhotoCard';
import { Memories } from './Memories';
import { RevealNote } from './RevealNote';
import { Player } from './Player';
import { Quiz } from './Quiz';
import { useProgress } from './useProgress';
import { useCompletion } from './useCompletion';
import { Stops } from './StopList';
import { titles } from './stops';

import { BookIndex, MemoryHeader, QuizMemory, Letter } from './Scrapbook';

type Props = {
  owner: string;
  run: Discovery;
  chapterId?: AdventureChapter;
  startInBook?: boolean;
  open: (id: AdventureChapter, book: boolean) => void;
  back: () => void;
};
export function Journey({ owner, run, chapterId, startInBook, open, back }: Props) {
  const load = useCallback((signal: AbortSignal) => read(run, chapterId, signal), [run, chapterId]);
  const { status, offline, locked, lastSync, refresh, deny, focused, active } = useProgress(load);
  const chapter = chapterId ? status?.chapters?.[chapterId] : undefined;
  const shared = sharedBook(run);
  // An earlier switch to the map must not override a newly opened finale.
  const defaultBook = chapterId ? !!startInBook : !!status?.scrapbook;
  const [choice, setChoice] = useState<{
    book: boolean;
    defaultBook: boolean;
  }>();
  const book = shared || (choice?.defaultBook === defaultBook ? choice.book : defaultBook);
  const [quizFinished, finishQuiz] = useState(false);
  const [busy, setBusy] = useState<Visit['action']>();
  const [error, setError] = useState('');
  const working = useRef(false);
  const [opening, setOpening] = useState(false);
  const [playRequested, setPlayRequested] = useState(false);
  const [list, setList] = useState(run.mode === 'preview');
  const [pin, select] = useState<AdventureChapter>();
  const [activity, showActivity] = useState(false);
  const [sealed, seal] = useState(false);
  // The letter and scrapbook return to their originating page after playback.
  const [replaying, setReplaying] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [selection, selectFind] = useState<{ slot: string; answered: boolean }>();
  const find = selection?.slot;
  const [failed, setFailed] = useState<Visit['action']>();
  function toggle(next: boolean) {
    setChoice({ book: next, defaultBook });
    seal(false);
    showActivity(false);
    setError('');
    setReplaying(false);
    setPlayRequested(false);
    setOpening(false);
    setFinishing(false);
    selectFind(undefined);
    setFailed(undefined);
  }
  async function act(intent: Visit) {
    if (working.current) return;
    working.current = true;
    setPlayRequested(intent.action === 'open' && !finale && focused && active);
    setFailed(undefined);
    setBusy(intent.action);
    setError('');
    try {
      const receipt = await visit(run, chapterId, intent);
      if (intent.action === 'open') {
        setOpening(true);
        setChoice({ book: false, defaultBook });
        showActivity(false);
      }
      await refresh(receipt.version);
    } catch (e) {
      setPlayRequested(false);
      setFailed(intent.action);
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
  const revealed =
    chapter?.canOpen && chapter.openedAt && chapter.video ? chapter.reveal : undefined;
  const finale = chapterId === 'dinner';
  const videoPage = !!revealed && (replaying || (!book && !activity && !finale));
  const letter = !!revealed && finale && !book && !videoPage;
  const completion = useCompletion(sync, chapterId, chapter, videoPage, lastSync);
  useEffect(() => {
    if (!focused || !active) setPlayRequested(false);
  }, [focused, active]);
  useEffect(() => {
    if (selection && !selection.answered && chapter?.responses?.[selection.slot])
      selectFind(undefined);
  }, [selection, chapter?.responses]);
  useEffect(() => {
    if (finishing && chapterId === 'head-spa' && completion.complete && focused && active) {
      setFinishing(false);
      back();
    }
  }, [finishing, chapterId, completion.complete, focused, active, back]);
  const bypass = !!status?.gpsBypass && chapterId !== 'dinner';
  const goRefresh = () => {
    setError('');
    setFailed(undefined);
    return refresh();
  };
  const preview = run.mode === 'preview';

  const arrived = chapter?.location;
  const lockedStop = chapter && !arrived && !(finale && chapter.canOpen);
  const pierArrival = chapterId === 'white-rock' && lockedStop;
  const invitation = finale && chapter?.canOpen && !revealed;
  const ready = chapter?.canOpen && !revealed;
  const showGift = sealed || (finishing && chapter?.activity === 'completed');
  const gift = ready && !shared && ((invitation && !book) || showGift || failed === 'open');
  const quiz =
    chapterId === 'white-rock' &&
    !!chapter?.questions?.length &&
    !!arrived &&
    !book &&
    !quizFinished &&
    chapter.activity !== 'skipped' &&
    (chapter.activity !== 'completed' ||
      chapter.questions.every((q) => chapter.responses?.[q.id] !== undefined));
  const name = chapterId ? titles[chapterId] : '';
  const title = videoPage
    ? finale
      ? 'Finale'
      : 'Your chapter'
    : book
      ? 'Scrapbook'
      : finale && chapter?.canOpen
        ? 'Finale'
        : gift
          ? 'Your chapter'
          : quiz
            ? 'Our little quiz'
            : arrived && chapterId === 'granville'
              ? 'Photo hunt'
              : 'Adventure';
  const banner = offline ? (
    <Notice warning>
      Can’t refresh right now.{' '}
      {lastSync
        ? 'Last checked ' + lastSync.toLocaleTimeString() + '.'
        : 'Reconnect and try again.'}
    </Notice>
  ) : undefined;
  const begin = !status?.beganAt;
  const index = !chapterId && !book && !begin;
  const exit = () => {
    if (find) selectFind(undefined);
    else if (showGift && !revealed) {
      seal(false);
      setFinishing(false);
      setFailed(undefined);
      setError('');
    } else if (replaying) {
      setReplaying(false);
      setPlayRequested(false);
    } else back();
  };
  const left = chapterId
    ? {
        title: find
          ? 'Finds'
          : replaying || (showGift && !revealed)
            ? 'Back'
            : book
              ? 'All pages'
              : 'Stops',
        icon: 'chevron-left' as const,
        onPress: exit,
      }
    : shared || (preview && begin)
      ? { title: 'Sessions', icon: 'chevron-left' as const, onPress: back }
      : (index && list) || book
        ? {
            title: 'Map',
            icon: 'map' as const,
            onPress: () => {
              setList(false);
              toggle(false);
            },
          }
        : undefined;
  const right =
    shared || (!chapterId && book) || begin || replaying || find
      ? undefined
      : book
        ? { title: 'Visit', icon: 'map' as const, onPress: () => toggle(false) }
        : {
            title: 'Scrapbook',
            icon: 'book' as const,
            onPress: () => toggle(true),
          };
  const action = (
    intent: Visit,
    label: string,
    icon: 'gift' | 'map-marker' | 'check' | 'refresh' = 'check'
  ) => (
    <Button
      title={label}
      icon={icon}
      variant="primary"
      loading={busy === intent.action}
      disabled={!!busy}
      onPress={() => act(intent)}
    />
  );
  const openGift =
    ready && !shared
      ? action({ action: 'open' }, finale ? 'Open my final capsule' : 'Open video', 'gift')
      : null;
  const showChapter = !gift && !videoPage && !letter;
  const sender = revealed?.sender ? 'From ' + revealed.sender : 'A message for you';
  // An organizer can mark a chapter complete without finishing its activity.
  const needsActivity =
    !finale &&
    !chapter?.canDone &&
    (!arrived || (chapter.activity !== 'completed' && chapter.activity !== 'skipped'));
  const messageReady =
    !finale && !book && (chapter?.activity === 'completed' || chapter?.activity === 'skipped');
  if (locked && !status) return <AccessNotice revoked retry={goRefresh} close={back} />;
  return (
    <Page
      title={begin && !shared ? 'LoveCapsule' : title}
      left={begin && !shared ? undefined : left}
      right={begin && !shared ? undefined : right}
      edge={index}
      refresh={goRefresh}
      resetKey={[
        book,
        quizFinished,
        activity,
        find,
        chapterId,
        list,
        !!gift,
        !!revealed,
        replaying,
        videoPage,
        begin,
      ].join('-')}
      banner={banner}
    >
      {preview ? <Label>Preview · {run.run.slice(0, 8)}</Label> : null}
      {completion.failed ? (
        <Notice warning>Couldn’t save chapter progress. Pull down to retry.</Notice>
      ) : null}
      {error && failed !== 'open' ? <Notice warning>{error}</Notice> : null}
      {!status ? (
        <View style={styles.middle}>
          <Heading center>{offline ? 'Can’t check access' : 'Checking access…'}</Heading>

          {offline ? <Button title="Retry connection" onPress={goRefresh} /> : null}
        </View>
      ) : begin ? (
        shared ? (
          <View style={styles.middle}>
            <Heading center>Our scrapbook</Heading>
            <Copy center>Memories will appear once your partner begins the adventure.</Copy>
            <Button title="Back to sessions" quiet onPress={back} />
          </View>
        ) : (
          <>
            <View style={styles.middle}>
              <View style={styles.centered}>
                <Label>Vancouver / Dec 20, 2026</Label>
              </View>
              <View>
                <Heading center>Happy</Heading>
                <Display center accent size={43}>
                  anniversary, my love.
                </Display>
              </View>
              <Copy center style={styles.personal}>
                {status.intro}
              </Copy>
              <View style={styles.centered}>
                <Glyph name="heart" />
              </View>
            </View>
            {action({ action: 'begin' }, 'Begin our adventure', 'gift')}
          </>
        )
      ) : !status.chapters ? (
        <Copy>This stop isn’t available. Refresh to try again.</Copy>
      ) : !chapterId ? (
        book ? (
          <BookIndex chapters={status.chapters} shared={shared} open={(id) => open(id, true)} />
        ) : (
          <Stops
            chapters={status.chapters}
            open={(id) => open(id, false)}
            list={list}
            selected={pin}
            select={select}
            showList={() => setList(true)}
          />
        )
      ) : !chapter ? (
        <Copy>This stop isn’t available. Refresh to try again.</Copy>
      ) : (
        <>
          {shared ? <Label>Shared book · View only</Label> : null}
          {gift ? (
            <>
              <Label>{name}</Label>
              <View style={styles.middle}>
                <View style={styles.centered}>
                  <Glyph name="gift" size={48} />
                </View>
                <Display center size={finale ? 42 : 32}>
                  {finale ? 'One last thing…' : 'A message for you'}
                </Display>
                <Copy center>
                  {finale
                    ? 'Before the evening ends, there’s one more moment I want us to share.'
                    : 'Someone who loves you recorded a little something for today.'}
                </Copy>
                {error ? (
                  <Notice warning>
                    We couldn’t confirm that your message opened. Pull down to retry.
                  </Notice>
                ) : null}
              </View>
              {!error ? openGift : null}
              {invitation ? (
                <Button quiet title="Dinner together" icon="camera" onPress={() => toggle(true)} />
              ) : (
                <Button quiet title="Come back later" onPress={back} />
              )}
            </>
          ) : null}
          {showChapter ? (
            <>
              {book ? (
                !find ? (
                  <MemoryHeader id={chapterId} chapter={chapter} shared={shared} />
                ) : null
              ) : (chapterId === 'white-rock' || chapterId === 'granville') &&
                arrived ? null : pierArrival || (arrived && !finale) ? (
                <View style={pierArrival ? styles.arrivalTitle : styles.activityTitle}>
                  <Heading large>{name}</Heading>
                </View>
              ) : (
                <Heading>{name}</Heading>
              )}
              {!book && lockedStop ? (
                <>
                  {chapterId === 'white-rock' ? (
                    <View style={styles.pier}>
                      <Image
                        source={require('../../../assets/images/anniversary-pier.jpg')}
                        style={styles.pierImage}
                        resizeMode="contain"
                        accessible={false}
                      />
                    </View>
                  ) : null}
                  <View style={chapterId === 'white-rock' ? styles.arrivalText : styles.middle}>
                    {finale ? (
                      <>
                        <Display>A table for two</Display>
                        <Copy>
                          Check in at dinner or return at 8:15 PM Vancouver time on December 20. You
                          can open the finale then, even without location access.
                        </Copy>
                      </>
                    ) : (
                      <>
                        <Display size={28}>
                          {busy === 'arrive'
                            ? 'Checking your location…'
                            : chapterId === 'white-rock'
                              ? 'Our first stop'
                              : 'A moment together'}
                        </Display>
                        <Copy>
                          Check in once you arrive at the destination. There's a surprise waiting
                          for you!
                        </Copy>
                      </>
                    )}
                  </View>
                  <View style={styles.group}>
                    {offline ? (
                      <Button
                        icon="refresh"
                        title="Retry connection"
                        onPress={goRefresh}
                        variant="primary"
                      />
                    ) : (
                      action(
                        {
                          action: 'arrive',
                          radius: bypass ? undefined : chapter.pin.radiusM,
                        },
                        busy === 'arrive'
                          ? 'Checking arrival…'
                          : failed === 'arrive'
                            ? 'Retry arrival'
                            : bypass
                              ? 'Check in'
                              : 'Check arrival',
                        'map-marker'
                      )
                    )}
                    <Button title="Choose another stop" quiet onPress={back} />
                  </View>
                </>
              ) : null}
              {chapterId === 'white-rock' && book && chapter.questions ? (
                <QuizMemory chapter={chapter} shared={shared} />
              ) : null}
              {quiz ? (
                <Quiz sync={sync} chapter={chapter} onContinue={() => finishQuiz(true)} />
              ) : null}
              {chapterId === 'white-rock' &&
              chapter.photos &&
              (book || (!quiz && !!chapter.video)) ? (
                <PhotoCard
                  sync={sync}
                  photos={chapter.photos}
                  title="A photo by the water"
                  target={{ chapter: 'white-rock', slot: 'memory' }}
                  centerStep={!book && !!ready}
                />
              ) : null}
              {chapterId !== 'white-rock' && !finale && chapter.photos ? (
                <Memories
                  sync={sync}
                  id={chapterId}
                  chapter={chapter}
                  book={book}
                  find={find}
                  onFind={(slot) =>
                    selectFind(slot ? { slot, answered: !!chapter.responses?.[slot] } : undefined)
                  }
                  onFinish={() => setFinishing(true)}
                />
              ) : null}
              {finale && !book && chapter.message && !revealed?.letter ? (
                <Note>{chapter.message}</Note>
              ) : null}
              {finale && book && chapter.photos ? (
                <PhotoCard
                  sync={sync}
                  title="Dinner together"
                  photos={chapter.photos}
                  target={{ chapter: 'dinner', slot: 'memory' }}
                />
              ) : null}
              {finale && revealed?.letter ? <Letter text={revealed.letter} compact /> : null}
              {ready && !shared && !find && (!quiz || chapter.activity !== 'completed') ? (
                <Button
                  disabled={!!busy}
                  loading={busy === 'open'}
                  variant="primary"
                  title={
                    finale ? 'Open my final capsule' : messageReady ? 'View message' : 'Open video'
                  }
                  icon="gift"
                  onPress={() => (messageReady ? seal(true) : act({ action: 'open' }))}
                />
              ) : null}
              {!book && chapterId === 'head-spa' && completion.complete ? (
                <Button variant="primary" title="Back to the map" onPress={back} />
              ) : null}
            </>
          ) : null}
          {revealed && (videoPage || letter) ? (
            <>
              <RevealNote animate={opening && !replaying}>
                <Label>{name}</Label>
                <Display size={38}>{sender}</Display>
              </RevealNote>
              {videoPage ? (
                <>
                  {sync.visible ? (
                    <Player
                      key={revealed.id}
                      run={run}
                      id={revealed.id}
                      deny={deny}
                      start={playRequested && (replaying || opening)}
                    />
                  ) : null}
                  <Button
                    variant="primary"
                    title={
                      replaying && finale && revealed.letter
                        ? 'Back to letter'
                        : replaying && book
                          ? 'Back to scrapbook'
                          : 'Continue chapter'
                    }
                    onPress={() => {
                      if (replaying || !needsActivity) exit();
                      else {
                        showActivity(true);
                        setOpening(false);
                        seal(false);
                      }
                    }}
                  />
                </>
              ) : revealed.letter ? (
                <Letter text={revealed.letter} compact={false} />
              ) : null}
            </>
          ) : null}
          {revealed && !videoPage && !find && (letter || book || activity) ? (
            <Button
              variant="primary"
              icon="play"
              title={letter ? 'Play video' : 'Replay video'}
              onPress={() => {
                setOpening(false);
                setPlayRequested(true);
                setReplaying(true);
              }}
            />
          ) : null}
          {showChapter && book && !shared && !find && !chapter.message ? (
            <Button title="Visit chapter" onPress={() => toggle(false)} />
          ) : null}
        </>
      )}
    </Page>
  );
}
