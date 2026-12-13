import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, HelperText, Text, TextInput, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { assignSurplus, goalViews, lastMonthSurplus, suggestSurplusSplit } from '@/repos/goals';
import { Card, CategoryAvatar, EmptyState, Money, muted } from '@/ui/components';
import { useHideAmounts, useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

export default function AssignSurplus() {
  const store = useStore();
  const theme = useTheme();
  const hidden = useHideAmounts();
  const todayISO = today();
  const surplus = useMemo(() => lastMonthSurplus(store, todayISO), [store, todayISO]);
  const views = useMemo(() => goalViews(store, todayISO).filter((v) => v.plan.status !== 'achieved'), [store, todayISO]);
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(suggestSurplusSplit(views, surplus.unassigned).map((p) => [p.id, p.amount ? paiseToInput(p.amount) : ''])),
  );
  const [error, setError] = useState<string | null>(null);

  const parsed = views.map((v) => ({ id: v.goal.id, amount: amounts[v.goal.id]?.trim() ? parseRupeesToPaise(amounts[v.goal.id]) : 0 }));
  const total = parsed.reduce((s, p) => s + (p.amount ?? 0), 0);

  if (!views.length || surplus.unassigned <= 0) {
    return <EmptyState icon="piggy-bank-outline" title="Nothing to assign" body="Last month’s savings are already put towards your goals." />;
  }

  function save() {
    if (parsed.some((p) => p.amount === null)) return setError('Check the amounts.');
    if (total <= 0) return setError('Enter an amount for at least one goal.');
    if (total > surplus.unassigned) return setError(`That is more than the ${formatINR(surplus.unassigned)} left over.`);
    assignSurplus(store, surplus.period, todayISO, parsed as { id: string; amount: number }[]);
    goBack();
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `Assign ${surplus.period.label} savings` }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
          Left over in {surplus.period.label}
          {surplus.period.rangeLabel !== surplus.period.label ? ` (${surplus.period.rangeLabel})` : ''}
        </Text>
        <Money value={surplus.unassigned} variant="headlineMedium" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
        <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
          Income minus spending{surplus.assigned ? `, less ${hidden ? '••••' : formatINR(surplus.assigned)} already assigned` : ''}. Split by
          what each goal needs a month; change any amount.
        </Text>
      </Card>
      <Card>
        <View style={{ gap: 12 }}>
          {views.map((v) => (
            <View key={v.goal.id} style={[styles.row, { gap: 12 }]}>
              <CategoryAvatar icon={v.goal.icon} color={v.goal.color} size={36} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyMedium" style={{ fontWeight: '600' }} numberOfLines={1}>
                  {v.goal.name}
                </Text>
                <Text variant="bodySmall" style={muted(theme)}>
                  needs {hidden ? '••••' : formatINR(v.plan.monthlyNeeded, { compact: true })}/mo
                </Text>
              </View>
              <TextInput
                mode="outlined"
                dense
                label="₹"
                keyboardType="decimal-pad"
                value={amounts[v.goal.id] ?? ''}
                onChangeText={(x) => setAmounts((a) => ({ ...a, [v.goal.id]: x }))}
                style={{ width: 120 }}
              />
            </View>
          ))}
        </View>
      </Card>
      <Text variant="bodyMedium" style={{ textAlign: 'right' }}>
        Assigning {hidden ? '••••' : formatINR(total)} of {hidden ? '••••' : formatINR(surplus.unassigned)}
      </Text>
      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Text variant="bodySmall" style={muted(theme)}>
        This marks the money for these goals; it stays in your accounts. Move it into the goal’s SIP or RD when you can.
      </Text>
      <Button mode="contained" onPress={save} contentStyle={{ paddingVertical: 6 }}>
        Assign
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
