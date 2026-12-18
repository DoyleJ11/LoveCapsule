import { router, useLocalSearchParams } from 'expo-router';
import { useRun } from '../../../src/features/anniversary/access';
import { Organizer } from '../../../src/features/anniversary/Organizer';
import { Button } from '../../../src/components/Button';

export default function Controls() {
  const { run } = useLocalSearchParams<{ run: string }>();
  const current = useRun(run);
  function finish() {
    current?.entry.refresh();
    router.dismissTo('/anniversary');
  }
  if (!current?.run.organizer) return <Button title="Return to sessions" onPress={finish} />;
  return (
    <Organizer key={current.key} owner={current.entry.owner} run={current.run} onReset={finish} />
  );
}
