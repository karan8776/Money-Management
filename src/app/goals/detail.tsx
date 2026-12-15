import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatDate, today } from '@/domain/dates';
import { formatINR, parseRupeesToPaise } from '@/domain/money';
import { addContribution, archiveGoal, contributions, deleteContribution, goalViews } from '@/repos/goals';
import { accountIcon } from '@/seed/defaults';
import { CategoryAvatar, EmptyState, Icon, Money, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatMonths, GOAL_STATUS, monthYear } from '@/ui/format';
import { Button, Callout, type CalloutTone, Field, HeroCard, Hint, IconButton, ListGroup, ListRow, Section, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { categoryTint, dark, layout, space, type } from '@/ui/tokens';

const ADVICE: Record<string, { tone: CalloutTone; title: string }> = {
  achieved: { tone: 'success', title: 'Keep it safe' },
  on_track: { tone: 'success', title: 'Keep going' },
  behind: { tone: 'warning', title: 'Falling behind' },
  not_started: { tone: 'info', title: 'Get started' },
  overdue: { tone: 'danger', title: 'The date has passed' },
};

export default function GoalDetail() {
  const store = useStore();
  const p = useTokens();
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
  // Inside the hero, so from the dark palette.
  const statusColor = { income: dark.positive, expense: dark.negative, warning: dark.warning, muted: dark.inkMuted }[status.tone];
  const inr = (n: number) => (hidden ? '₹ ••••' : formatINR(n, { compact: true }));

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
    const paise = parseRupeesToPaise(amount);
    if (!paise) return setError('Enter an amount.');
    try {
      addContribution(store, goal.id, sign * paise, todayISO, sign > 0 ? 'Set aside' : 'Taken out');
      setAmount('');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: goal.name,
          headerRight: () => (
            <IconButton
              icon="pencil-outline"
              accessibilityLabel="Edit goal"
              onPress={() => router.push({ pathname: '/goals/edit', params: { id: goal.id } })}
            />
          ),
        }}
      />
      <HeroCard>
        <View style={{ gap: space.lg }}>
          <View style={[styles.row, { gap: space.md }]}>
            <CategoryAvatar icon={goal.icon} color={goal.color} size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.bodySm, { color: dark.inkMuted }]}>
                {monthYear(goal.targetDate)} · {formatMonths(plan.monthsLeft)} to go
              </Text>
              <View style={[styles.row, { gap: 4 }]}>
                <Icon name={status.icon} size={16} color={statusColor} />
                <Text style={[type.titleSm, { color: statusColor }]}>{status.label}</Text>
              </View>
            </View>
            <Text style={[type.display, { color: dark.ink }]}>{plan.progressPct}%</Text>
          </View>
          <ProgressBar value={plan.progressPct} color={categoryTint(goal.color, 'dark').fg} />
          <StatGroup>
            <StatTile label="Saved" amount={view.saved} compact />
            <StatTile label={`Target ${monthYear(goal.targetDate).slice(-4)}`} amount={plan.futureTarget} compact />
            <StatTile label="Per month" amount={plan.monthlyNeeded} compact />
          </StatGroup>
          <Text style={[type.bodySm, { color: dark.inkMuted }]}>
            {inr(goal.target)} in today’s money, growing {goal.inflationBp / 100}% a year. Savings assumed to earn {goal.returnBp / 100}% a year.
          </Text>
        </View>
      </HeroCard>

      <Callout tone={ADVICE[plan.status].tone} icon="lightbulb-on-outline" title={ADVICE[plan.status].title} body={advice} />

      <ListGroup title="Accounts saving for it">
        {view.linked.map((b) => (
          <ListRow
            key={b.account.id}
            left={<CategoryAvatar icon={accountIcon(b.account.type)} color={p.mode === 'dark' ? p.lime : p.link} size={36} />}
            title={`${b.account.name}${b.account.isPrivate ? '  🔒' : ''}`}
            right={<Money value={b.value} style={[type.amount, { color: p.ink }]} />}
            chevron
            onPress={() =>
              b.account.type === 'investment'
                ? router.push({ pathname: '/networth/investment', params: { id: b.account.id } })
                : router.push({ pathname: '/transactions', params: { accountId: b.account.id } })
            }
          />
        ))}
        <ListRow
          icon={view.linked.length ? 'link-variant' : 'link-variant-plus'}
          title={view.linked.length ? 'Change linked accounts' : 'Link an account'}
          description={view.linked.length ? undefined : 'The SIP, RD or savings account holding this money counts here.'}
          onPress={() => router.push({ pathname: '/goals/edit', params: { id: goal.id } })}
        />
      </ListGroup>

      <Section
        title="Money set aside"
        footnote="For money that isn’t in a linked account, e.g. part of your savings account you are keeping for this."
      >
        <Field label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
        <Hint error>{error}</Hint>
        <View style={[styles.row, { gap: space.sm }]}>
          <Button mode="contained" icon="plus" style={styles.grow} onPress={() => add(1)}>
            Set aside
          </Button>
          <Button mode="tonal" icon="minus" style={styles.grow} onPress={() => add(-1)}>
            Take out
          </Button>
        </View>
      </Section>
      {history.length ? (
        <ListGroup title="History">
          {history.map((c) => (
            <ListRow
              key={c.id}
              icon={c.amount > 0 ? 'tray-arrow-down' : 'tray-arrow-up'}
              title={c.note ?? (c.amount > 0 ? 'Set aside' : 'Taken out')}
              description={formatDate(c.date)}
              right={
                <View style={[styles.row, { gap: space.xs }]}>
                  <Money value={c.amount} kind={c.amount < 0 ? 'expense' : 'income'} showPlus style={type.amount} />
                  <IconButton icon="delete-outline" size={18} accessibilityLabel="Delete entry" onPress={() => deleteContribution(store, c.id)} />
                </View>
              }
            />
          ))}
        </ListGroup>
      ) : null}

      <Button
        onPress={() => archiveGoal(store, goal.id, !goal.archived)}
        icon={goal.archived ? 'archive-arrow-up-outline' : 'archive-outline'}
        style={styles.center}
      >
        {goal.archived ? 'Unarchive goal' : plan.status === 'achieved' ? 'Done: archive goal' : 'Archive goal'}
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flexGrow: 1, flexBasis: 0, alignSelf: 'auto' },
  center: { alignSelf: 'center', marginTop: -space.md },
});
