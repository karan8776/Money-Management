import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, HelperText, IconButton, Text, TextInput, TouchableRipple, useTheme } from 'react-native-paper';

import { formatDate, today } from '@/domain/dates';
import { formatINR, parseRupeesToPaise } from '@/domain/money';
import { addContribution, archiveGoal, contributions, deleteContribution, goalViews } from '@/repos/goals';
import { accountIcon } from '@/seed/defaults';
import { Card, CategoryAvatar, EmptyState, Icon, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatMonths, GOAL_STATUS, monthYear } from '@/ui/format';

export default function GoalDetail() {
  const store = useStore();
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const { id } = useLocalSearchParams<{ id: string }>();
  const todayISO = today();
  const view = useQuery((s) => goalViews(s, todayISO, true).find((v) => v.goal.id === id), [id, todayISO]);
  const history = useQuery((s) => contributions(s, id), [id]);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!view) return <EmptyState icon="flag-outline" title="Goal not found" />;
  const { goal, plan } = view;
  const status = GOAL_STATUS[plan.status];
  const statusColor = status.tone === 'muted' ? theme.colors.onSurfaceVariant : t[status.tone];
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));

  const advice = {
    achieved: `You have enough. Consider moving it to a safe option (FD, liquid fund) so a market fall doesn’t undo it.`,
    on_track: `At your recent pace of ${inr(view.monthlyPace)} a month, you should reach about ${inr(plan.projected)} by ${monthYear(goal.targetDate)}.`,
    behind: view.monthlyPace
      ? `At your recent pace of ${inr(view.monthlyPace)} a month, you would reach about ${inr(plan.projected)}: ${inr(plan.shortfall)} short. Raise it to ${inr(plan.monthlyNeeded)} a month, push the date out, or lower the target.`
      : `Nothing was added in the last 3 months. What you have grows to about ${inr(plan.projected)}: ${inr(plan.shortfall)} short. Put away ${inr(plan.monthlyNeeded)} a month, push the date out, or lower the target.`,
    not_started: `Start a SIP or RD of ${inr(plan.monthlyNeeded)} a month and link it here, or set money aside below.`,
    overdue: `The target date has passed with ${inr(plan.futureTarget - view.saved)} still to go. Edit the goal to pick a new date.`,
  }[plan.status];

  function add(sign: 1 | -1) {
    const p = parseRupeesToPaise(amount);
    if (!p) return setError('Enter an amount.');
    try {
      addContribution(store, goal.id, sign * p, todayISO, sign > 0 ? 'Set aside' : 'Taken out');
      setAmount('');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: goal.name,
          headerRight: () => (
            <IconButton icon="pencil-outline" accessibilityLabel="Edit goal" onPress={() => router.push({ pathname: '/goals/edit', params: { id: goal.id } })} />
          ),
        }}
      />
      <Card>
        <View style={{ gap: 10 }}>
          <View style={[styles.row, { gap: 12 }]}>
            <CategoryAvatar icon={goal.icon} color={goal.color} size={48} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyMedium" style={muted(theme)}>
                {monthYear(goal.targetDate)} · {formatMonths(plan.monthsLeft)} to go
              </Text>
              <View style={[styles.row, { gap: 4 }]}>
                <Icon name={status.icon} size={18} color={statusColor} />
                <Text variant="titleSmall" style={{ color: statusColor, fontWeight: '700' }}>
                  {status.label}
                </Text>
              </View>
            </View>
            <Text variant="headlineSmall" style={{ fontWeight: '800' }}>
              {plan.progressPct}%
            </Text>
          </View>
          <ProgressBar value={plan.progressPct} color={goal.color} />
          <View style={[styles.row, { gap: 8 }]}>
            <Stat label="Saved" value={view.saved} />
            <Stat label={`Needed by ${monthYear(goal.targetDate).slice(-4)}`} value={plan.futureTarget} />
            <Stat label="Per month" value={plan.monthlyNeeded} />
          </View>
          <Text variant="bodySmall" style={muted(theme)}>
            {inr(goal.target)} in today’s money, growing {goal.inflationBp / 100}% a year. Savings assumed to earn {goal.returnBp / 100}% a year.
          </Text>
        </View>
      </Card>

      <Card style={{ flexDirection: 'row', gap: 12, backgroundColor: `${statusColor}14`, borderColor: 'transparent' }}>
        <Icon name="lightbulb-on-outline" color={statusColor} />
        <Text variant="bodyMedium" style={{ flex: 1 }}>
          {advice}
        </Text>
      </Card>

      <SectionTitle
        title="Accounts saving for it"
        action={
          <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push({ pathname: '/goals/edit', params: { id: goal.id } })}>
            Change
          </Text>
        }
      />
      <Card padded={false}>
        {view.linked.length === 0 ? (
          <Text variant="bodyMedium" style={[muted(theme), { padding: 16 }]}>
            None yet. Link the SIP, RD or savings account that holds this money; its value then counts here and SIP transfers into it
            set your pace.
          </Text>
        ) : (
          view.linked.map((b, i) => (
            <TouchableRipple
              key={b.account.id}
              onPress={() =>
                b.account.type === 'investment'
                  ? router.push({ pathname: '/networth/investment', params: { id: b.account.id } })
                  : router.push({ pathname: '/transactions', params: { accountId: b.account.id } })
              }
              style={i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant } : undefined}
            >
              <View style={styles.listRow}>
                <CategoryAvatar icon={accountIcon(b.account.type)} color={theme.colors.primary} size={32} />
                <Text variant="bodyMedium" style={{ flex: 1, fontWeight: '600' }}>
                  {b.account.name}
                  {b.account.isPrivate ? '  🔒' : ''}
                </Text>
                <Money value={b.value} variant="bodyMedium" />
              </View>
            </TouchableRipple>
          ))
        )}
      </Card>

      <SectionTitle title="Money set aside" />
      <Card>
        <View style={{ gap: 8 }}>
          <Text variant="bodySmall" style={muted(theme)}>
            For money that isn’t in a linked account, e.g. part of your savings account you are keeping for this.
          </Text>
          <TextInput mode="outlined" label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
          {error ? <HelperText type="error">{error}</HelperText> : null}
          <View style={[styles.row, { gap: 8 }]}>
            <Button mode="contained" icon="plus" style={{ flex: 1 }} onPress={() => add(1)}>
              Set aside
            </Button>
            <Button mode="outlined" icon="minus" style={{ flex: 1 }} onPress={() => add(-1)}>
              Take out
            </Button>
          </View>
        </View>
      </Card>
      {history.length ? (
        <Card padded={false}>
          {history.map((c, i) => (
            <View key={c.id} style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
              <View style={{ flex: 1 }}>
                <Text variant="bodyMedium">{c.note ?? (c.amount > 0 ? 'Set aside' : 'Taken out')}</Text>
                <Text variant="bodySmall" style={muted(theme)}>
                  {formatDate(c.date)}
                </Text>
              </View>
              <Money value={c.amount} kind={c.amount < 0 ? 'expense' : 'income'} showPlus variant="bodyMedium" />
              <IconButton icon="delete-outline" size={18} accessibilityLabel="Delete entry" onPress={() => deleteContribution(store, c.id)} />
            </View>
          ))}
        </Card>
      ) : null}

      <Button onPress={() => archiveGoal(store, goal.id, !goal.archived)} icon={goal.archived ? 'archive-arrow-up-outline' : 'archive-outline'}>
        {goal.archived ? 'Unarchive goal' : plan.status === 'achieved' ? 'Done: archive goal' : 'Archive goal'}
      </Button>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelSmall" style={muted(theme)} numberOfLines={1}>
        {label}
      </Text>
      <Money value={value} compact variant="titleMedium" style={{ fontWeight: '700' }} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
