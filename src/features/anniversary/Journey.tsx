import { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';

import type { Discovery, AdventureChapter } from '../../types/adventure';
import { Denied, LocationError, read, sharedBook, visit, type Visit } from './api';
import {
  Button,
  Copy,
  Heading,
  Label,
  Display,
  Status,
  Note,
  Notice,
  Glyph,
  Page,
  styles,
} from './cards';
import { AccessNotice } from './AccessNotice';
import { PhotoCard } from './PhotoCard';
import { Memories } from './Memories';
import { RevealNote } from './RevealNote';
import { Player } from './Player';
import { Quiz } from './Quiz';
import { useProgress } from './useProgress';
import { Stops } from './StopList';
import { progress, titles } from './stops';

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
  const [choice, setChoice] = useState<{ book: boolean; defaultBook: boolean }>();
  const book = shared || (choice?.defaultBook === defaultBook ? choice.book : defaultBook);
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState<Visit['action']>();
  const [error, setError] = useState('');
  const working = useRef(false);
  const [opening, setOpening] = useState(false);
  const [list, setList] = useState(run.mode === 'preview');
  const [pin, select] = useState<AdventureChapter>();
  const [activity, showActivity] = useState(false);
  const [sealed, seal] = useState(false);
  const [playSession, newSession] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [after, setAfter] = useState(false);
  const [failed, setFailed] = useState<Visit['action']>();
  function toggle(next: boolean) {
    setChoice({ book: next, defaultBook });
    setLater(false);
    seal(false);
    showActivity(false);
    setError('');
    setPlaying(false);
    newSession((n) => n + 1);
    setOpening(false);
    setAfter(false);
    setFailed(undefined);
  }
  async function act(intent: Visit) {
    if (working.current) return;
    working.current = true;
    setFailed(undefined);
    setBusy(intent.action);
    setError('');
    try {
      const receipt = await visit(run, chapterId, intent);
      if (intent.action === 'open') {
        setOpening(true);
        showActivity(false);
      }
      await refresh(receipt.version);
      if (intent.action === 'done') toggle(true);
      if (intent.action === 'open' && finale) {
        setChoice({ book: true, defaultBook });
        setAfter(false);
      }
    } catch (e) {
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
  const bypass = !!status?.gpsBypass && chapterId !== 'dinner';
  const goRefresh = () => {
    setError('');
    setFailed(undefined);
    void refresh();
  };
  const reload = { title: 'Refresh', icon: 'refresh' as const, onPress: goRefresh };
  const preview = run.mode === 'preview';

  const arrived = chapter?.location;
  const lockedStop = chapter && !arrived && !(finale && chapter.canOpen);
  const invitation = finale && chapter?.canOpen && !revealed;
  const ready = chapter?.canOpen && !revealed;
  const gift = ready && !shared && ((invitation && !book) || sealed || failed === 'open');
  const name = chapterId ? titles[chapterId] : '';
  const title = book
    ? 'Scrapbook'
    : finale && chapter?.canOpen
      ? 'Finale'
      : gift || revealed
        ? 'Your chapter'
        : arrived && chapterId === 'white-rock'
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
    if (sealed && !revealed) {
      seal(false);
      return;
    }
    if (playing) {
      setPlaying(false);
      newSession((n) => n + 1);
      if (finale && !shared) setAfter(true);
    } else back();
  };
  const left = chapterId
    ? {
        title: playing || (sealed && !revealed) ? 'Back' : book ? 'All pages' : 'Stops',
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
        : reload;
  const right =
    shared || (!chapterId && book) || begin
      ? reload
      : book
        ? { title: 'Visit', icon: 'map' as const, onPress: () => toggle(false) }
        : { title: 'Scrapbook', icon: 'book' as const, onPress: () => toggle(true) };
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
  const compactLabel = chapter?.bonus
    ? 'Optional bonus'
    : 'Stop ' + String(chapter?.order ?? '').padStart(2, '0');
  const openGift =
    ready && !shared
      ? action({ action: 'open' }, finale ? 'Open my final capsule' : 'Open video', 'gift')
      : null;
  const done =
    chapter?.canDone && !shared ? (
      <Button
        title="Mark chapter complete"
        icon="check"
        disabled={!!busy}
        loading={busy === 'done'}
        onPress={() => act({ action: 'done' })}
      />
    ) : null;
  const completed = !!chapter?.completion && !book && !finale && !opening && !activity;
  const revealPage = !!revealed && !book && !activity && !completed;
  const firstLetter = finale && opening && !!revealed;
  const showChapter = chapter && chapterId && !gift && !playing && !after;
  const canPlay = focused && active && !!revealed && !!chapter?.canOpen;
  if (locked && !status) return <AccessNotice revoked retry={goRefresh} close={back} />;
  return (
    <Page
      title={begin && !shared ? 'LoveCapsule' : title}
      left={begin && !shared ? undefined : left}
      right={begin && !shared ? undefined : right}
      edge={index}
      refresh={
        ((begin && !shared) || (chapterId && !shared && !playing)) && !locked && !!status
          ? goRefresh
          : undefined
      }
      resetKey={[book, chapterId, list, !!gift, !!revealed, playing, after, begin].join('-')}
      banner={banner}
    >
      {preview ? (
        <Status good icon="eye">
          PREVIEW · {run.run.slice(0, 8)}
        </Status>
      ) : null}
      {error && failed !== 'open' ? <Notice warning>{error}</Notice> : null}
      {!status ? (
        <View style={styles.middle}>
          <Heading center>{offline ? 'Can’t check access' : 'Checking access…'}</Heading>

          <Button icon="refresh" title="Refresh" onPress={goRefresh} />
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
                  anniversary, love.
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
            <Copy muted center>
              Five chapters and one optional stop
            </Copy>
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
            refresh={goRefresh}
          />
        )
      ) : !chapter ? (
        <Copy>This stop isn’t available. Refresh to try again.</Copy>
      ) : (
        <>
          {shared ? (
            <View style={styles.nav}>
              <Label>Live / Shared book</Label>
              <Status icon="eye">View only</Status>
            </View>
          ) : null}
          {gift ? (
            <>
              <View style={styles.nav}>
                <Label>{name}</Label>
                <Status good icon="gift">
                  {chapter.video?.source === 'time'
                    ? 'Ready at 8:15 PM'
                    : arrived && finale
                      ? 'Arrived'
                      : 'Video ready'}
                </Status>
              </View>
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
                    We couldn’t confirm that your message opened. Please refresh and try again.
                  </Notice>
                ) : null}
              </View>
              {error ? (
                <Button
                  title="Refresh chapter"
                  icon="refresh"
                  variant="primary"
                  onPress={goRefresh}
                />
              ) : (
                openGift
              )}
              {invitation ? (
                <>
                  <Copy muted center>
                    You decide when to press play.
                  </Copy>
                  <Button
                    quiet
                    title="Dinner together"
                    icon="camera"
                    onPress={() => toggle(true)}
                  />
                </>
              ) : (
                <Button quiet title="Come back later" onPress={back} />
              )}
              {done}
            </>
          ) : null}
          {showChapter ? (
            <>
              {book ? (
                <MemoryHeader id={chapterId} chapter={chapter} shared={shared} />
              ) : completed ? (
                <>
                  <View style={styles.nav}>
                    <Label>{compactLabel}</Label>
                    <Status good icon="check">
                      Completed
                    </Status>
                  </View>
                  <Heading>{name}</Heading>
                  <View style={styles.middle}>
                    <Note>{chapter.message}</Note>
                    <Copy muted>{progress(chapter)}</Copy>
                  </View>
                  <Button title="Back to the map" variant="primary" onPress={back} />
                  <Button quiet title="View scrapbook page" onPress={() => toggle(true)} />
                  <Button quiet title="Visit chapter" onPress={() => showActivity(true)} />
                </>
              ) : revealPage && revealed ? (
                <>
                  <Label>{name}</Label>
                  <View style={styles.middle}>
                    <RevealNote animate={opening}>
                      <Display size={40}>
                        {revealed.sender ? 'From ' + revealed.sender : 'A message for you'}
                      </Display>
                      <Note label="A little hello">{revealed.description}</Note>
                    </RevealNote>
                  </View>
                </>
              ) : (
                <View style={styles.group}>
                  <View style={styles.nav}>
                    <Label>{chapterId === 'white-rock' && arrived ? name : compactLabel}</Label>
                    <Status
                      good={!!arrived || !!chapter.video}
                      icon={
                        chapter.video ? 'gift' : arrived ? 'check' : finale ? 'lock' : 'map-marker'
                      }
                    >
                      {finale && !chapter.video
                        ? 'Locked'
                        : chapter.video
                          ? chapter.openedAt
                            ? 'Video opened'
                            : 'Video ready'
                          : progress(chapter).split(' · ')[0]}
                    </Status>
                  </View>
                  {(chapterId === 'white-rock' || chapterId === 'granville') && arrived ? null : (
                    <Heading>{name}</Heading>
                  )}
                </View>
              )}
              {!completed && !revealPage && !firstLetter ? (
                <>
                  {!book && chapter.activity === 'skipped' ? (
                    <Notice>Activity skipped. You can still add a photo later.</Notice>
                  ) : null}
                  {!book && lockedStop ? (
                    <View style={styles.middle}>
                      {finale ? (
                        <>
                          <Display>A table for two</Display>
                          <Copy>
                            Check in at dinner or return at 8:15 PM Vancouver time on December 20.
                            You can open the finale then, even without location access.
                          </Copy>
                        </>
                      ) : (
                        <>
                          <Heading small>
                            {busy === 'arrive'
                              ? 'Checking your location once…'
                              : bypass
                                ? 'Check in without location'
                                : failed === 'arrive'
                                  ? 'We couldn’t verify your location'
                                  : 'A moment together'}
                          </Heading>
                          <Copy>
                            {bypass
                              ? 'You can check in without location.'
                              : 'We’ll check your location once at this stop. We won’t track your walk.'}
                          </Copy>
                        </>
                      )}
                      {offline ? (
                        <Button
                          icon="refresh"
                          title="Retry connection"
                          onPress={goRefresh}
                          variant="primary"
                        />
                      ) : (
                        action(
                          { action: 'arrive', radius: bypass ? undefined : chapter.pin.radiusM },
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
                  ) : null}
                  {chapterId === 'white-rock' &&
                  chapter.message &&
                  (book || !chapter.questions || chapter.activity === 'completed') ? (
                    <Note>{chapter.message}</Note>
                  ) : null}
                  {chapterId === 'white-rock' && chapter.questions ? (
                    book ? (
                      <QuizMemory chapter={chapter} shared={shared} />
                    ) : (
                      <Quiz sync={sync} chapter={chapter} />
                    )
                  ) : null}
                  {chapterId === 'white-rock' &&
                  chapter.photos &&
                  (book || (!later && !!chapter.video)) ? (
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
                </>
              ) : null}
              {finale && chapter.message && !revealed?.letter ? (
                <Note>{chapter.message}</Note>
              ) : null}
              {finale && book && chapter.photos && !opening ? (
                <PhotoCard
                  sync={sync}
                  title="Dinner together"
                  photos={chapter.photos}
                  target={{ chapter: 'dinner', slot: 'memory' }}
                />
              ) : null}
              {finale && revealed?.letter ? (
                <Letter text={revealed.letter} compact={!opening} />
              ) : null}
              {ready && !shared ? (
                <Button
                  disabled={!!busy}
                  loading={busy === 'open'}
                  variant="primary"
                  title={
                    finale
                      ? 'Open my final capsule'
                      : chapter.activity === 'completed' && chapterId !== 'white-rock'
                        ? 'View message'
                        : 'Open video'
                  }
                  icon="gift"
                  onPress={() =>
                    chapter.activity === 'completed' && !finale && chapterId !== 'white-rock'
                      ? seal(true)
                      : act({ action: 'open' })
                  }
                />
              ) : null}
            </>
          ) : null}
          {after ? (
            <View style={styles.middle}>
              <Display center>Our day, together</Display>
              <Copy center>
                You can return to any unfinished stops and add photos whenever you like.
              </Copy>
              <Button title="Open our scrapbook" icon="book" variant="primary" onPress={back} />
              <Button title="Add a dinner photo" icon="camera" onPress={() => toggle(true)} />
            </View>
          ) : null}
          {playing ? (
            <>
              <Label>{name}</Label>
              <Heading>{revealed?.sender ? 'From ' + revealed.sender : 'Your video'}</Heading>
            </>
          ) : null}
          {canPlay ? (
            <Player
              key={revealed.id + '.' + playSession}
              run={run}
              id={revealed.id}
              deny={deny}
              onPlayback={() => {
                setOpening(false);
                setPlaying(true);
              }}
              label={(book && !opening) || completed || after ? 'Replay video' : 'Play video'}
            />
          ) : null}
          {playing ? <Button quiet title="Return to chapter" onPress={exit} /> : null}
          {showChapter ? done : null}
          {showChapter && revealPage && !shared ? (
            <Button
              title="Continue chapter"
              onPress={() => {
                showActivity(true);
                setOpening(false);
                seal(false);
              }}
            />
          ) : null}
          {showChapter && revealPage ? (
            <Button
              title="View chapter in scrapbook"
              quiet
              icon="book"
              onPress={() => toggle(true)}
            />
          ) : null}
          {showChapter && firstLetter ? (
            <Button quiet title="Add a dinner photo" onPress={() => toggle(true)} />
          ) : null}
          {showChapter && book && revealed?.sender && !finale ? (
            <Copy center muted>
              From {revealed.sender}
            </Copy>
          ) : null}
          {showChapter && book && !shared && !chapter.message ? (
            <Button title="Visit chapter" onPress={() => toggle(false)} />
          ) : null}
        </>
      )}
    </Page>
  );
}
