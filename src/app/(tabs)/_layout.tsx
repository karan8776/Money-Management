import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useTheme } from 'react-native-paper';

import { isOnboarded } from '@/repos/setup';
import { useQuery } from '@/ui/data';
import { FloatingTabBar } from '@/ui/tab-bar';

export default function TabsLayout() {
  const theme = useTheme();
  const onboarded = useQuery(isOnboarded);
  if (!onboarded) return <Redirect href="/onboarding" />;

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: theme.colors.background },
        headerTitleStyle: { fontFamily: theme.fonts.headlineSmall.fontFamily, fontWeight: '800', fontSize: 24 },
        headerTitleAlign: 'left',
        sceneStyle: { backgroundColor: theme.colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', headerShown: false }} />
      <Tabs.Screen name="transactions" options={{ title: 'Activity' }} />
      <Tabs.Screen name="budgets" options={{ title: 'Budgets' }} />
      <Tabs.Screen name="more" options={{ title: 'More' }} />
    </Tabs>
  );
}
