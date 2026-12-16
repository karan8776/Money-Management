import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Category } from '@/db/schema';
import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { describeSchedule, monthlyMultiplier } from '@/domain/recurring';
import { cadenceLabel, whenLabel } from '@/domain/recurring-detect';
import { listRecurring, markPaid } from '@/repos/recurring';
import { dismissSuggestion, recurringSuggestions, trackSuggestion, undismissSuggestion, type Suggestion } from '@/repos/recurring-detect';
import { listCategories } from '@/repos/setup';
import { rescheduleReminders } from '@/platform/reminders';
import { EmptyState, Icon, Money } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { Button, HeroCard, IconTile, ListGroup, ListRow, Overline, Pressable, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { Toast } from '@/ui/toast';
import { alpha, layout, radius, space, type } from '@/ui/tokens';

type Note = { message: string; icon: string; action: { label: string; onPress: () => void } };

export default function RecurringList() {
  const p = useTokens();
  const store = useStore();
  const todayISO = today();
  const rules = useQuery(listRecurring);
  const cats = useQuery((s) => new Map(listCategories(s).map((c) => [c.id, c])));
  const found = useQuery((s) => recurringSuggestions(s, todayISO), [todayISO]);
  const [note, setNote] = useState<Note | null>(null);

  function track(sg: Suggestion) {
    const id = trackSuggestion(store, sg, todayISO);
    rescheduleReminders(store).catch(() => undefined);
    setNote({
      message: `${sg.name} added: ${sg.steady ? 'recorded' : 'you’ll be reminded'} ${whenLabel(sg) || cadenceLabel(sg.cadence)}`,
      icon: 'calendar-check-outline',
      action: { label: 'Edit', onPress: () => router.push({ pathname: '/recurring/edit', params: { id } }) },
    });
  }

  function dismiss(sg: Suggestion) {
    dismissSuggestion(store, sg, todayISO);
    setNote({
      message: `Won’t suggest ${sg.name} again`,
      icon: 'eye-off-outline',
      action: { label: 'Undo', onPress: () => undismissSuggestion(store, sg) },
    });
  }
  const active = rules.filter((r) => r.active);
  const monthlyOut = active.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);
  const monthlyIn = active.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount * monthlyMultiplier(r), 0);

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView contentContainerStyle={styles.screen}>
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

        {found.length ? (
          <View style={{ gap: space.md }}>
            <Overline style={{ marginLeft: space.xs }}>Found in your payments</Overline>
            {found.map((sg) => (
              <SuggestionCard
                key={sg.key}
                sg={sg}
                category={sg.categoryId ? cats.get(sg.categoryId) : undefined}
                todayISO={todayISO}
                onTrack={() => track(sg)}
                onDismiss={() => dismiss(sg)}
              />
            ))}
          </View>
        ) : null}

        {rules.length === 0 ? (
          found.length ? null : (
            <EmptyState
              icon="calendar-sync-outline"
              title="Automate the regular stuff"
              body="Add rent, EMIs, SIPs, school fees, subscriptions and salary once. The app records them on the due date and reminds you beforehand."
            />
          )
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
      <Toast
        visible={!!note}
        message={note?.message ?? ''}
        icon={note?.icon}
        action={note?.action}
        onDismiss={() => setNote(null)}
        aboveTabBar={false}
      />
    </View>
  );
}

/** "You pay ₹649 to Netflix every month": track it in one tap, check the details first, or say it isn't regular. */
function SuggestionCard({
  sg,
  category,
  todayISO,
  onTrack,
  onDismiss,
}: {
  sg: Suggestion;
  category: Category | undefined;
  todayISO: string;
  onTrack: () => void;
  onDismiss: () => void;
}) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const money = (n: number) => (hidden ? '₹ ••••' : formatINR(n));
  const withYear = (d: string) => formatDate(d, d.slice(0, 4) !== todayISO.slice(0, 4));
  const notes: { icon: string; text: string; color: string }[] = [];
  if (!sg.steady)
    notes.push({
      icon: 'swap-vertical',
      text: `Varies ${money(sg.minAmount)}–${money(sg.maxAmount)}: you’ll be reminded to enter the amount`,
      color: p.inkMuted,
    });
  if (sg.previousAmount) notes.push({ icon: 'tag-arrow-up-outline', text: `Changed from ${money(sg.previousAmount)}`, color: p.inkMuted });
  const icon = sg.kind === 'transfer' ? 'swap-horizontal' : (category?.icon ?? (sg.kind === 'income' ? 'cash-plus' : 'calendar-sync-outline'));
  const verb = sg.kind === 'income' ? 'received' : sg.kind === 'transfer' ? 'moved' : 'paid';

  return (
    <View style={[styles.card, { backgroundColor: p.surface, borderColor: p.hairline }]}>
      <Pressable
        onPress={() => router.push({ pathname: '/recurring/edit', params: { suggestion: sg.key } })}
        accessibilityLabel={`Check ${sg.name} before tracking it`}
        style={[styles.row, { gap: space.md }]}
      >
        <IconTile icon={icon} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
            {sg.name}
          </Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>
            {[`${sg.count}× ${verb} since ${withYear(sg.firstDate)}`, whenLabel(sg)].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[type.amount, { color: sg.kind === 'income' ? p.positive : p.ink, fontSize: 17 }]}>
            {sg.steady ? '' : '~'}
            {money(sg.amount)}
          </Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>{cadenceLabel(sg.cadence)}</Text>
        </View>
      </Pressable>
      {notes.map((n) => (
        <View key={n.text} style={[styles.row, { gap: space.sm }]}>
          <Icon name={n.icon} size={16} color={n.color} />
          <Text style={[type.bodySm, { flex: 1, color: n.color }]}>{n.text}</Text>
        </View>
      ))}
      <View style={[styles.row, { gap: space.sm, justifyContent: 'flex-end' }]}>
        <Button icon="close" onPress={onDismiss}>
          Not regular
        </Button>
        <Button mode="tonal" icon="check" onPress={onTrack}>
          Track it
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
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
