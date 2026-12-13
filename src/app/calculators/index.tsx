import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { List, Text, useTheme } from 'react-native-paper';

import { CALCULATORS } from '@/ui/calculators';
import { Card, Icon, muted } from '@/ui/components';

export default function Calculators() {
  const theme = useTheme();
  const groups = [...new Set(CALCULATORS.map((c) => c.group))];
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Calculators' }} />
      {groups.map((g) => (
        <View key={g} style={{ gap: 8 }}>
          <Text variant="labelLarge" style={styles.group}>
            {g}
          </Text>
          <Card padded={false}>
            {CALCULATORS.filter((c) => c.group === g).map((c) => (
              <List.Item
                key={c.key}
                title={c.title}
                description={c.description}
                titleStyle={{ fontWeight: '600' }}
                left={() => (
                  <View style={[styles.icon, { backgroundColor: theme.colors.primaryContainer }]}>
                    <Icon name={c.icon} color={theme.colors.primary} size={22} />
                  </View>
                )}
                right={(p) => <List.Icon {...p} icon="chevron-right" />}
                onPress={() => router.push({ pathname: '/calculators/[kind]', params: { kind: c.key } })}
              />
            ))}
          </Card>
        </View>
      ))}
      <Text variant="bodySmall" style={[muted(theme), styles.footer]}>
        Estimates for planning, not investment advice. Returns are never guaranteed; rates and tax rules change.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  group: { marginTop: 12, marginLeft: 4 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  footer: { textAlign: 'center', marginTop: 16, paddingHorizontal: 16 },
});
