import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { assignSurplus, goalViews, lastMonthSurplus, suggestSurplusSplit } from '@/repos/goals';
import { CategoryAvatar, EmptyState, Money } from '@/ui/components';
import { useHideAmounts, useStore } from '@/ui/data';
import { Button, Field, HeroCard, Hint, Overline, Section } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function AssignSurplus() {
  const store = useStore();
  const p = useTokens();
  const hidden = useHideAmounts();
  const todayISO = today();
  const surplus = useMemo(() => lastMonthSurplus(store, todayISO), [store, todayISO]);
  const views = useMemo(() => goalViews(store, todayISO).filter((v) => v.plan.status !== 'achieved'), [store, todayISO]);
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(suggestSurplusSplit(views, surplus.unassigned).map((x) => [x.id, x.amount ? paiseToInput(x.amount) : ''])),
  );
  const [error, setError] = useState<string | null>(null);

  const parsed = views.map((v) => ({ id: v.goal.id, amount: amounts[v.goal.id]?.trim() ? parseRupeesToPaise(amounts[v.goal.id]) : 0 }));
  const total = parsed.reduce((sum, x) => sum + (x.amount ?? 0), 0);

  if (!views.length || surplus.unassigned <= 0) {
    return (
      <View style={{ flex: 1, backgroundColor: p.bg }}>
        <Stack.Screen options={{ title: 'Assign savings' }} />
        <EmptyState icon="piggy-bank-outline" title="Nothing to assign" body="Last month’s savings are already put towards your goals." />
      </View>
    );
  }

  function save() {
    if (parsed.some((x) => x.amount === null)) return setError('Check the amounts.');
    if (total <= 0) return setError('Enter an amount for at least one goal.');
    if (total > surplus.unassigned) return setError(`That is more than the ${formatINR(surplus.unassigned)} left over.`);
    assignSurplus(store, surplus.period, todayISO, parsed as { id: string; amount: number }[]);
    goBack();
  }

  const over = total > surplus.unassigned;
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `Assign ${surplus.period.label} savings` }} />
      <HeroCard>
        <Overline color={dark.inkMuted}>
          {`Left over in ${surplus.period.label}${surplus.period.rangeLabel !== surplus.period.label ? ` (${surplus.period.rangeLabel})` : ''}`}
        </Overline>
        <Money value={surplus.unassigned} hero style={{ color: dark.ink, fontSize: 40 }} />
        <Text style={[type.bodySm, { color: dark.inkMuted }]}>
          Income minus spending{surplus.assigned ? `, less ${hidden ? '••••' : formatINR(surplus.assigned)} already assigned` : ''}. Split by what
          each goal needs a month; change any amount.
        </Text>
      </HeroCard>
      <Section
        title="Put towards"
        footnote="This marks the money for these goals; it stays in your accounts. Move it into the goal’s SIP or RD when you can."
      >
        {views.map((v) => (
          <View key={v.goal.id} style={[styles.row, { gap: space.md }]}>
            <CategoryAvatar icon={v.goal.icon} color={v.goal.color} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
                {v.goal.name}
              </Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>
                needs {hidden ? '••••' : formatINR(v.plan.monthlyNeeded, { compact: true })}/mo
              </Text>
            </View>
            <Field
              dense
              label="₹"
              keyboardType="decimal-pad"
              value={amounts[v.goal.id] ?? ''}
              onChangeText={(x) => setAmounts((a) => ({ ...a, [v.goal.id]: x }))}
              style={{ width: 120 }}
              accessibilityLabel={`Amount for ${v.goal.name}`}
            />
          </View>
        ))}
        <View style={[styles.total, { borderColor: p.hairline }]}>
          <Text style={[type.body, { color: p.inkMuted, flex: 1 }]}>Assigning</Text>
          <Text style={[type.amount, { color: over ? p.danger : p.ink }]}>
            {hidden ? '••••' : formatINR(total)} of {hidden ? '••••' : formatINR(surplus.unassigned)}
          </Text>
        </View>
      </Section>
      <Hint error style={{ marginTop: -space.lg }}>
        {error}
      </Hint>
      <Button mode="contained" icon="check" onPress={save} style={{ alignSelf: 'stretch' }}>
        Assign
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  total: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
});
