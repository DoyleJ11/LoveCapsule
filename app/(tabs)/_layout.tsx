import React from 'react';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Tabs, router } from 'expo-router';
import { AccessNotice } from '../../src/features/anniversary/AccessNotice';
import { Modal, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '../../src/components/Button';
import { Colors } from '../../src/constants/theme';

import { AdventureAccess, useAdventureAccess } from '../../src/features/anniversary/access';

function TabBarIcon(props: {
  name: React.ComponentProps<typeof FontAwesome>['name'];
  color: string;
}) {
  return <FontAwesome size={24} style={{ marginBottom: -3 }} {...props} />;
}

export default function TabLayout() {
  const [showAccess, setShowAccess] = React.useState(false);
  const { entry, failed, refresh } = useAdventureAccess();
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];

  return (
    <AdventureAccess.Provider value={entry}>
      {failed && !entry ? (
        <SafeAreaView edges={['top']} style={{ backgroundColor: colors.surface }}>
          <Button
            compact
            title="Can’t check access · Retry"
            onPress={() => {
              setShowAccess(true);
              refresh();
            }}
          />
          <Modal visible={showAccess} onRequestClose={() => setShowAccess(false)}>
            <AccessNotice
              retry={refresh}
              close={() => {
                setShowAccess(false);
                router.navigate('/');
              }}
            />
          </Modal>
        </SafeAreaView>
      ) : null}
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarStyle: {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
          },
          headerStyle: {
            backgroundColor: colors.background,
          },
          headerTintColor: colors.text,
          headerTitleAllowFontScaling: false,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color }) => <TabBarIcon name="home" color={color} />,
          }}
        />
        <Tabs.Screen
          name="entries"
          options={{
            title: 'Diary',
            headerShown: false,
            tabBarIcon: ({ color }) => <TabBarIcon name="book" color={color} />,
          }}
        />
        <Tabs.Screen
          name="reveal"
          options={{
            title: 'Reveal',
            headerShown: false,
            tabBarIcon: ({ color }) => <TabBarIcon name="gift" color={color} />,
          }}
        />
        <Tabs.Protected guard={!!entry}>
          <Tabs.Screen
            name="anniversary"
            options={{
              tabBarActiveTintColor: colorScheme === 'dark' ? colors.primaryLight : '#A34430',
              title: entry?.runs.some((r) => r.organizer) ? 'Controls' : 'Anniversary',
              headerShown: false,
              tabBarIcon: ({ color }) => <TabBarIcon name="heart" color={color} />,
            }}
          />
        </Tabs.Protected>
        <Tabs.Screen
          name="settings"
          options={{
            title: 'Settings',
            headerShown: false,
            tabBarIcon: ({ color }) => <TabBarIcon name="cog" color={color} />,
          }}
        />
      </Tabs>
    </AdventureAccess.Provider>
  );
}
