import { useContext } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';

import { AdventureAccess } from '../../../src/features/anniversary/access';
import {
  Button,
  Copy,
  Heading,
  Label,
  Page,
  Status,
  styles,
} from '../../../src/features/anniversary/cards';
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
  return <Sessions runs={runs} refresh={refresh} />;
}
export function Sessions({
  runs,
  refresh,
}: {
  runs: import('../../../src/types/adventure').Discovery[];
  refresh: () => void;
}) {
  return (
    <Page title="Controls" refresh={refresh}>
      <View style={styles.middle}>
        <Label>December 20, 2026</Label>
        <Heading>Choose a session</Heading>
        <Copy>Live changes reach your partner. Each preview has its own progress and photos.</Copy>
        {runs
          .filter((r) => r.organizer)
          .map(({ run, mode }) => {
            const controls = (
              <Button
                title={mode === 'live' ? 'Live controls' : 'Preview controls'}
                icon="wrench"
                variant={mode === 'live' ? 'primary' : 'secondary'}
                onPress={() =>
                  router.push({
                    pathname: '/anniversary/controls',
                    params: { run },
                  })
                }
              />
            );
            return (
              <View key={run} style={styles.group}>
                <View style={styles.nav}>
                  <Label>
                    {mode === 'live' ? 'Partner' : 'Rehearsal'} / {run.slice(0, 8)}
                  </Label>
                  <Status
                    icon={mode === 'live' ? 'shield' : 'eye'}
                    good={mode === 'preview'}
                    warning={mode === 'live'}
                  >
                    {mode === 'live' ? 'LIVE' : 'PREVIEW'}
                  </Status>
                </View>
                {mode === 'live' ? controls : null}
                {mode === 'preview' ? (
                  <Button
                    title="Play preview"
                    icon="map"
                    onPress={() =>
                      router.push({
                        pathname: '/anniversary/visit',
                        params: { run },
                      })
                    }
                  />
                ) : (
                  <Button
                    title="Shared scrapbook"
                    icon="book"
                    onPress={() =>
                      router.push({
                        pathname: '/anniversary/visit',
                        params: { run, view: 'book' },
                      })
                    }
                  />
                )}
                {mode === 'preview' ? controls : null}
              </View>
            );
          })}
      </View>
    </Page>
  );
}
