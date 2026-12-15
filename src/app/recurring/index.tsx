import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatDate, today } from '@/domain/dates';
import { describeSchedule, monthlyMultiplier } from '@/domain/recurring';
import { listRecurring, markPaid } from '@/repos/recurring';
import { listCategories } from '@/repos/setup';
import { EmptyState, Icon, Money } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, HeroCard, ListGroup, ListRow, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { alpha, layout, radius, space, type } from '@/ui/tokens';

export default function RecurringList() {
  const p = useTokens();
  const store = useStore();
  const rules = useQuery(listRecurring);
  const cats = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  const active = rules.filter((r) => r.active);
  const monthlyOut = active.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);
  const monthlyIn = active.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Recurring & bills' }} />
      <HeroCard>
        <StatGroup>
          <StatTile
            label="Fixed · month"
            amount={Math.round(monthlyOut)}
            kind="expense"
            caption={`${active.filter((r) => r.kind === 'expense').length} bills & EMIs`}
          />
          <StatTile
            label="Income · month"
            amount={Math.round(monthlyIn)}
            kind="income"
            caption={monthlyIn ? `${Math.round((monthlyOut / monthlyIn) * 100)}% goes to fixed costs` : 'Add your salary'}
          />
        </StatGroup>
      </HeroCard>

      {rules.length === 0 ? (
        <EmptyState
          icon="calendar-sync-outline"
          title="Automate the regular stuff"
          body="Add rent, EMIs, SIPs, school fees, subscriptions and salary once. The app records them on the due date and reminds you beforehand."
        />
      ) : (
        <ListGroup title={`${active.length} active${rules.length > active.length ? ` · ${rules.length - active.length} paused` : ''}`}>
          {rules.map((r) => {
            const c = r.categoryId ? cats.get(r.categoryId) : undefined;
            const overdue = !r.autoPost && r.nextDate <= today();
            return (
              <View key={r.id}>
                <ListRow
                  icon={r.kind === 'transfer' ? 'swap-horizontal' : (c?.icon ?? 'calendar-sync-outline')}
                  iconColor={r.kind === 'transfer' ? p.transfer : (c?.color ?? (p.mode === 'dark' ? p.lime : p.link))}
                  title={r.active ? r.name : `${r.name} (paused)`}
                  description={`${describeSchedule(r)} · next ${formatDate(r.nextDate, false)} · ${r.autoPost ? 'auto' : 'reminder only'}`}
                  right={
                    <Money
                      value={r.amount}
                      kind={r.kind === 'income' ? 'income' : undefined}
                      style={[type.amount, r.kind === 'income' ? null : { color: p.ink }]}
                    />
                  }
                  chevron
                  onPress={() => router.push({ pathname: '/recurring/edit', params: { id: r.id } })}
                />
                {overdue ? (
                  <View style={[styles.due, { backgroundColor: alpha(p.warning, p.mode === 'dark' ? 0.12 : 0.1) }]}>
                    <Icon name="calendar-alert" size={18} color={p.warning} />
                    <Text style={[type.bodySm, { color: p.ink, flex: 1 }]}>
                      Due {r.nextDate === today() ? 'today' : formatDate(r.nextDate, false)}. Paid it?
                    </Text>
                    <Button compact mode="tonal" icon="check" onPress={() => markPaid(store, r, today())}>
                      Mark paid
                    </Button>
                  </View>
                ) : null}
              </View>
            );
          })}
        </ListGroup>
      )}
      <Button mode="contained" icon="plus" onPress={() => router.push('/recurring/edit')} style={{ alignSelf: 'stretch' }}>
        Add recurring item
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  due: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.md,
    marginBottom: space.md,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: space.xs,
    borderRadius: radius.md,
  },
});
