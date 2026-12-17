import { useContext } from 'react';
import { ScrollView } from 'react-native';
import { router } from 'expo-router';
import { Button } from '../../../src/components/Button';
import { AdventureAccess } from '../../../src/features/anniversary/access';
import { Card, Copy, Heading, styles } from '../../../src/features/anniversary/cards';
import { Journey } from '../../../src/features/anniversary/Journey';

export default function Anniversary() {
  const entry = useContext(AdventureAccess);
  if (!entry) return null;
  const { owner, runs, refresh } = entry;
  const player = runs.find((r) => r.mode === 'live' && !r.organizer);
  if (player)
    return (
      <Journey
        key={owner + player.run}
        owner={owner}
        run={player}
        open={(chapter, book) =>
          router.push({
            pathname: '/anniversary/visit',
            params: { run: player.run, chapter, view: book ? 'book' : 'visit' },
          })
        }
        back={() => router.replace('/anniversary')}
      />
    );
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Heading>Choose a session</Heading>
      <Copy>Live changes reach your partner. Each preview has its own progress and photos.</Copy>
      {runs
        .filter((r) => r.organizer)
        .map(({ run, mode }) => (
          <Card key={run}>
            <Heading>{mode === 'live' ? 'LIVE · Partner' : 'PREVIEW · Rehearsal'}</Heading>
            <Copy muted>Dec 20, 2026 · Session {run.slice(0, 8)}</Copy>
            {mode === 'preview' ? (
              <Button
                title="Play preview"
                icon="map"
                onPress={() => router.push({ pathname: '/anniversary/visit', params: { run } })}
              />
            ) : (
              <Button
                title="Shared scrapbook"
                icon="book"
                onPress={() =>
                  router.push({ pathname: '/anniversary/visit', params: { run, view: 'book' } })
                }
              />
            )}
            <Button
              title={mode === 'live' ? 'Live controls' : 'Preview controls'}
              icon="wrench"
              variant={mode === 'live' ? 'primary' : 'secondary'}
              onPress={() => router.push({ pathname: '/anniversary/controls', params: { run } })}
            />
          </Card>
        ))}
      <Button title="Refresh" icon="refresh" onPress={refresh} />
    </ScrollView>
  );
}
