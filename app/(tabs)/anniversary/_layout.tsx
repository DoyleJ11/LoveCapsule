import { useContext } from 'react';
import { Stack } from 'expo-router';
import { AdventureAccess } from '../../../src/features/anniversary/access';
import { PhotoMemoryContext, usePhotoMemory } from '../../../src/features/anniversary/photoMemory';
import { useColors } from '../../../src/features/anniversary/cards';

export default function AdventureLayout() {
  const colors = useColors();
  const entry = useContext(AdventureAccess);
  const memory = usePhotoMemory(entry);
  const organizer = entry?.runs.some((r) => r.organizer) ?? false;
  return (
    <PhotoMemoryContext.Provider value={memory}>
      <Stack
        key={entry?.owner}
        screenOptions={{
          headerShown: false,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          contentStyle: { backgroundColor: colors.background },
          headerBackButtonDisplayMode: 'minimal',
        }}
      >
        <Stack.Screen
          name="index"
          options={{ title: organizer ? 'Anniversary controls' : 'Our anniversary' }}
        />
        <Stack.Screen name="visit" options={{ title: 'Our anniversary' }} />
        <Stack.Protected guard={organizer}>
          <Stack.Screen name="controls" options={{ title: 'Organizer' }} />
        </Stack.Protected>
      </Stack>
    </PhotoMemoryContext.Provider>
  );
}
