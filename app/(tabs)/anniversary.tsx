import { useContext, useState } from 'react';
import { View } from 'react-native';
import { Button } from '../../src/components/Button';
import { PreviewAccess } from '../../src/features/anniversary/access';
import { WhiteRock } from '../../src/features/anniversary/WhiteRock';

export default function PreviewScreen() {
  const entry = useContext(PreviewAccess);
  const [choice, setChoice] = useState<string>();
  if (!entry) return null;
  const { runs, owner } = entry;
  const run = runs.length === 1 ? runs[0] : runs.find((id) => id === choice);
  if (!run)
    return (
      <View>
        {runs.map((id, i) => (
          <Button key={id} title={'Open preview ' + (i + 1)} onPress={() => setChoice(id)} />
        ))}
      </View>
    );
  return (
    <WhiteRock
      key={owner + run}
      owner={owner}
      run={run}
      leave={runs.length > 1 ? () => setChoice(undefined) : undefined}
    />
  );
}
