import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button } from '../../components/Button';
import { Denied, visit, type Visit } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { PhotoCard } from './PhotoCard';
import { Player } from './Player';
import { Quiz, RecoveryPanel } from './Quiz';
import { useProgress } from './useProgress';

function completedAt(at: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Vancouver',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(at));
}

type Page = 'list' | 'chapter' | 'book';
export function WhiteRock({
  owner,
  run,
  leave,
}: {
  owner: string;
  run: string;
  leave?: () => void;
}) {
  const colors = useColors();
  const { status, offline, locked, lastSync, refresh, deny, focused } = useProgress(run);
  const chapter = status?.chapters?.['white-rock'];
  const [page, setPage] = useState<Page>('list');
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState<Visit['action']>();
  const [error, setError] = useState('');
  const working = useRef(false);
  const scroll = useRef<ScrollView>(null);
  function navigate(next: Page) {
    setPage(next);
    setLater(false);
    setError('');
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  async function act(intent: Visit) {
    if (working.current) return;
    working.current = true;
    setBusy(intent.action);
    setError('');
    try {
      const receipt = await visit(run, intent);
      await refresh(receipt.version);
      if (intent.action === 'done') navigate('book');
    } catch (e) {
      if (e instanceof Denied) deny();
      else {
        setError(
          intent.action === 'arrive'
            ? 'Couldn’t confirm arrival. Check location permission and signal, move closer, or use preview controls.'
            : 'Couldn’t confirm the change. Refresh or try again.'
        );
        void refresh();
      }
    } finally {
      setBusy(undefined);
      working.current = false;
    }
  }
  const scope = ['preview', owner, status?.event, run, 'white-rock'].join('.');
  const sync = { scope, run, refresh, deny };
  const book = page === 'book';
  const revealed = chapter?.openedAt && chapter.video ? chapter.reveal : undefined;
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
          PREVIEW · DEC 20, 2026
        </Text>
        <Button title="Refresh" icon="refresh" compact onPress={() => refresh()} />
      </View>
      {leave ? <Button title="Other previews" onPress={leave} /> : null}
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
            ? 'This preview isn’t available.'
            : offline
              ? 'Waiting for a connection.'
              : 'Checking access…'}
        </Copy>
      ) : !status.beganAt ? (
        <Card>
          <Heading>Our anniversary</Heading>
          <Copy>{status.intro}</Copy>
          <Copy muted>Start when you’re ready. You can come back to your memories anytime.</Copy>
          <Button
            title="Begin"
            variant="primary"
            loading={!!busy}
            onPress={() => act({ action: 'begin' })}
          />
        </Card>
      ) : chapter ? (
        <>
          <View style={styles.nav}>
            {page !== 'list' ? (
              <Button title="All stops" icon="arrow-left" onPress={() => navigate('list')} />
            ) : (
              <Heading>Our adventure</Heading>
            )}
            {book ? (
              <Button title="Visit chapter" onPress={() => navigate('chapter')} />
            ) : (
              <Button title="Scrapbook" icon="book" onPress={() => navigate('book')} />
            )}
          </View>
          {book ? <Heading>Our scrapbook</Heading> : null}
          <Card>
            <Heading>1 · White Rock Pier</Heading>
            <Copy muted>
              {chapter.location ? 'Arrived' : 'Arrival pending'} ·{' '}
              {chapter.activity === 'skipped'
                ? 'Quiz skipped'
                : chapter.activity === 'completed'
                  ? 'Quiz complete'
                  : 'Relationship quiz'}
            </Copy>
            {chapter.completion ? (
              <Copy>Completed · {completedAt(chapter.completion.at)} Vancouver</Copy>
            ) : null}
            {chapter.video ? (
              <Copy>{chapter.openedAt ? 'Video opened' : 'A video is ready'}</Copy>
            ) : null}
            {page === 'list' ? (
              <Button
                title="Visit White Rock"
                variant="primary"
                icon="map-marker"
                onPress={() => navigate('chapter')}
              />
            ) : (
              <>
                {chapter.message ? <Copy>{chapter.message}</Copy> : null}
                {!chapter.location && !book ? (
                  <View style={styles.group}>
                    <Copy>
                      {status.gpsBypass
                        ? 'You can check in without location.'
                        : 'Check your location once to start the quiz. We won’t track your walk.'}
                    </Copy>
                    <Button
                      title="Check arrival"
                      variant="primary"
                      disabled={!!busy}
                      loading={busy === 'arrive'}
                      onPress={() =>
                        act({
                          action: 'arrive',
                          radius: status.gpsBypass ? undefined : chapter.pin.radiusM,
                        })
                      }
                    />
                  </View>
                ) : null}
                {book && !chapter.message ? (
                  <Copy>Visit White Rock to start this memory.</Copy>
                ) : null}
              </>
            )}
          </Card>
          {page !== 'list' ? (
            <>
              {chapter.questions ? <Quiz sync={sync} chapter={chapter} book={book} /> : null}
              {chapter.photos && (book || !later) ? (
                <PhotoCard
                  sync={sync}
                  photos={chapter.photos}
                  onContinue={book ? undefined : () => setLater(true)}
                />
              ) : null}
              {!book && later ? (
                <Button title="Add or retry photo" onPress={() => setLater(false)} />
              ) : null}
              {chapter.canOpen ? (
                <Card>
                  {revealed ? (
                    <>
                      <Heading>
                        {revealed.sender ? 'From ' + revealed.sender : 'A message for you'}
                      </Heading>
                      {revealed.description ? <Copy>{revealed.description}</Copy> : null}
                    </>
                  ) : (
                    <>
                      <Heading>A message for you</Heading>
                      <Button
                        title="Open video"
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
              {focused && revealed ? <Player key={revealed.id} run={run} id={revealed.id} /> : null}
              {chapter.canDone ? (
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
          ) : null}
          <RecoveryPanel sync={sync} version={status.version} />
        </>
      ) : (
        <Copy>This stop isn’t available. Refresh to try again.</Copy>
      )}
    </ScrollView>
  );
}
