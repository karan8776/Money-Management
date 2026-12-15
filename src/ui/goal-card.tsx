import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { formatINR } from '@/domain/money';
import type { GoalView } from '@/repos/goals';

import { CategoryAvatar, Icon, ProgressBar } from './components';
import { useHideAmounts } from './data';
import { formatMonths, GOAL_STATUS, monthYear } from './format';
import { Pressable } from './kit';
import { useTokens } from './theme';
import { categoryTint, radius, space, type } from './tokens';

/** One goal with its progress, used on the Goals list and Home. */
export function GoalRow({ view, compact }: { view: GoalView; compact?: boolean }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const { goal, plan } = view;
  const status = GOAL_STATUS[plan.status];
  const color = { income: p.positive, expense: p.negative, warning: p.warning, muted: p.inkMuted }[status.tone];
  const inr = (n: number) => (hidden ? '••••' : formatINR(n, { compact: true }));
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/goals/detail', params: { id: goal.id } })}
      scaleTo={0.985}
      style={[styles.row, { paddingVertical: compact ? space.xs : space.sm }]}
      accessibilityRole="button"
      accessibilityLabel={`${goal.name}, ${status.label}, ${plan.progressPct}%`}
    >
      <View style={styles.head}>
        <CategoryAvatar icon={goal.icon} color={goal.color} size={compact ? 32 : 40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
            {goal.name}
          </Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
            {monthYear(goal.targetDate)} · {formatMonths(plan.monthsLeft)}
          </Text>
        </View>
        <View style={[styles.pill, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
          <Icon name={status.icon} size={14} color={color} />
          <Text style={[type.label, { color }]}>{status.label}</Text>
        </View>
      </View>
      <ProgressBar value={plan.progressPct} color={categoryTint(goal.color, p.mode).fg} height={6} />
      <View style={[styles.head, { justifyContent: 'space-between' }]}>
        <Text style={[type.bodySm, { color: p.inkMuted, flexShrink: 1 }]} numberOfLines={1}>
          {inr(view.saved)} of {inr(plan.futureTarget)} · {plan.progressPct}%
        </Text>
        {plan.status !== 'achieved' && plan.monthlyNeeded > 0 ? (
          <Text style={[type.bodySm, { color: p.ink, fontWeight: '600' }]}>{inr(plan.monthlyNeeded)}/mo needed</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.sm, borderRadius: radius.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill },
});
