import { router, useLocalSearchParams } from 'expo-router';
import { useRun } from '../../../src/features/anniversary/access';
import { Journey } from '../../../src/features/anniversary/Journey';
import { isStop } from '../../../src/features/anniversary/stops';
import { Button } from '../../../src/components/Button';

export default function Visit() {
  const { run, chapter, view } = useLocalSearchParams<{
    run: string;
    chapter?: string;
    view?: string;
  }>();
  const current = useRun(run);
  if (
    !current ||
    (current.run.organizer && current.run.mode === 'live' && view !== 'book') ||
    (chapter !== undefined && !isStop(chapter))
  ) {
    return <Button title="Return to anniversary" onPress={() => router.replace('/anniversary')} />;
  }
  return (
    <Journey
      key={current.key + '.' + chapter}
      owner={current.entry.owner}
      run={current.run}
      chapterId={chapter}
      startInBook={chapter ? view === 'book' : undefined}
      open={(id, book) =>
        router.push({
          pathname: '/anniversary/visit',
          params: { run, chapter: id, view: book ? 'book' : 'visit' },
        })
      }
      back={() => (router.canGoBack() ? router.back() : router.replace('/anniversary'))}
    />
  );
}
