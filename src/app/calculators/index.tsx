import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { CALCULATORS } from '@/ui/calculators';
import { IconTile, ListGroup, ListRow } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { layout, space, type } from '@/ui/tokens';

export default function Calculators() {
  const p = useTokens();
  const groups = [...new Set(CALCULATORS.map((c) => c.group))];
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Calculators' }} />
      {groups.map((g) => (
        <ListGroup key={g} title={g}>
          {CALCULATORS.filter((c) => c.group === g).map((c) => (
            <ListRow
              key={c.key}
              left={<IconTile icon={c.icon} size={36} />}
              title={c.title}
              description={c.description}
              onPress={() => router.push({ pathname: '/calculators/[kind]', params: { kind: c.key } })}
            />
          ))}
        </ListGroup>
      ))}
      <Text style={[type.bodySm, styles.footer, { color: p.inkMuted }]}>
        Estimates for planning, not investment advice. Returns are never guaranteed; rates and tax rules change.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  footer: { textAlign: 'center', paddingHorizontal: space.lg, marginTop: -space.sm },
});
