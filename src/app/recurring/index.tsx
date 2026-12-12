import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { describeSchedule, monthlyMultiplier } from '@/domain/recurring';
import { listRecurring, markPaid } from '@/repos/recurring';
import { listCategories } from '@/repos/setup';
import { Card, CategoryAvatar, EmptyState, Money, muted, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';

export default function RecurringList() {
  const theme = useTheme();
  const store = useStore();
  const t = useTone();
  const hidden = useHideAmounts();
  const rules = useQuery(listRecurring);
  const cats = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  const active = rules.filter((r) => r.active);
  const monthlyOut = active.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);
  const monthlyIn = active.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Recurring & bills' }} />
      <Card style={{ flexDirection: 'row', gap: 16 }}>
        <View style={{ flex: 1 }}>
          <Text variant="labelMedium" style={muted(theme)}>
            Fixed costs / month
          </Text>
          <Text variant="titleLarge" style={{ fontWeight: '800', color: t.expense }}>
            {hidden ? '₹ ••••' : formatINR(Math.round(monthlyOut), { compact: true })}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="labelMedium" style={muted(theme)}>
            Regular income / month
          </Text>
          <Text variant="titleLarge" style={{ fontWeight: '800', color: t.income }}>
            {hidden ? '₹ ••••' : formatINR(Math.round(monthlyIn), { compact: true })}
          </Text>
        </View>
      </Card>

      {rules.length === 0 ? (
        <Card>
          <EmptyState
            icon="calendar-sync-outline"
            title="Automate the regular stuff"
            body="Add rent, EMIs, SIPs, school fees, subscriptions and salary once. The app records them on the due date and reminds you beforehand."
          />
        </Card>
      ) : (
        <Card padded={false}>
          {rules.map((r, i) => {
            const c = r.categoryId ? cats.get(r.categoryId) : undefined;
            const overdue = !r.autoPost && r.nextDate <= today();
            return (
              <TouchableRipple
                key={r.id}
                onPress={() => router.push({ pathname: '/recurring/edit', params: { id: r.id } })}
                style={i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant } : undefined}
              >
                <View style={styles.row}>
                  <CategoryAvatar
                    icon={r.kind === 'transfer' ? 'swap-horizontal' : c?.icon ?? 'calendar-sync-outline'}
                    color={r.kind === 'transfer' ? t.transfer : c?.color ?? theme.colors.primary}
                    size={40}
                  />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyLarge" style={{ fontWeight: '600', opacity: r.active ? 1 : 0.5 }}>
                      {r.name}
                    </Text>
                    <Text variant="bodySmall" style={muted(theme)}>
                      {describeSchedule(r)} · next {formatDate(r.nextDate, false)}
                      {r.autoPost ? ' · auto' : ' · reminder only'}
                      {r.active ? '' : ' · paused'}
                    </Text>
                    {overdue ? (
                      <Button compact mode="contained-tonal" style={{ alignSelf: 'flex-start', marginTop: 6 }} onPress={() => markPaid(store, r, today())}>
                        Mark paid
                      </Button>
                    ) : null}
                  </View>
                  <Money value={r.amount} kind={r.kind === 'income' ? 'income' : undefined} variant="bodyLarge" style={{ fontWeight: '600' }} />
                </View>
              </TouchableRipple>
            );
          })}
        </Card>
      )}
      <Button mode="contained" icon="plus" onPress={() => router.push('/recurring/edit')} style={{ marginTop: 4 }}>
        Add recurring item
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
});
