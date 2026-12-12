import { Redirect, Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';
import { useTheme } from 'react-native-paper';

import { isOnboarded } from '@/repos/setup';
import { Icon } from '@/ui/components';
import { useQuery } from '@/ui/data';

export default function TabsLayout() {
  const theme = useTheme();
  const onboarded = useQuery(isOnboarded);
  if (!onboarded) return <Redirect href="/onboarding" />;

  const icon = (name: string) =>
    function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
      return <Icon name={focused ? name.replace('-outline', '') : name} color={String(color)} size={24} />;
    };

  return (
    <Tabs
      screenOptions={{
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '700' },
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        tabBarStyle: { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', headerShown: false, tabBarIcon: icon('home-variant-outline') }} />
      <Tabs.Screen name="transactions" options={{ title: 'Activity', tabBarIcon: icon('format-list-bulleted') }} />
      <Tabs.Screen name="budgets" options={{ title: 'Budgets', tabBarIcon: icon('chart-donut') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('dots-horizontal') }} />
    </Tabs>
  );
}
