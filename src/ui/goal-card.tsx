import { router } from 'expo-router';
import { View } from 'react-native';
import { Text, TouchableRipple, useTheme } from 'react-native-paper';

import { formatINR } from '@/domain/money';
import type { GoalView } from '@/repos/goals';

import { CategoryAvatar, Icon, muted, ProgressBar, styles, useTone } from './components';
import { useHideAmounts } from './data';
import { formatMonths, GOAL_STATUS, monthYear } from './format';

/** One goal with its progress, used on the Goals list and Home. */
export function GoalRow({ view, compact }: { view: GoalView; compact?: boolean }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const { goal, plan } = view;
  const status = GOAL_STATUS[plan.status];
  const color = status.tone === 'muted' ? theme.colors.onSurfaceVariant : t[status.tone];
  const inr = (p: number) => (hidden ? '••••' : formatINR(p, { compact: true }));
  return (
    <TouchableRipple onPress={() => router.push({ pathname: '/goals/detail', params: { id: goal.id } })} style={{ borderRadius: 12 }}>
      <View style={{ gap: 6, paddingVertical: compact ? 4 : 8 }}>
        <View style={[styles.row, { gap: 12 }]}>
          <CategoryAvatar icon={goal.icon} color={goal.color} size={compact ? 32 : 40} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
              {goal.name}
            </Text>
            <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
              {monthYear(goal.targetDate)} · {formatMonths(plan.monthsLeft)}
            </Text>
          </View>
          <View style={[styles.row, { gap: 4 }]}>
            <Icon name={status.icon} size={16} color={color} />
            <Text variant="labelMedium" style={{ color }}>
              {status.label}
            </Text>
          </View>
        </View>
        <ProgressBar value={plan.progressPct} color={goal.color} />
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text variant="bodySmall" style={muted(theme)}>
            {inr(view.saved)} of {inr(plan.futureTarget)} · {plan.progressPct}%
          </Text>
          {plan.status !== 'achieved' && plan.monthlyNeeded > 0 ? (
            <Text variant="bodySmall" style={{ fontWeight: '600' }}>
              {inr(plan.monthlyNeeded)}/mo needed
            </Text>
          ) : null}
        </View>
      </View>
    </TouchableRipple>
  );
}
