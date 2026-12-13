import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Text, TouchableRipple, useTheme } from 'react-native-paper';

import type { Insight, InsightTarget } from '@/domain/insights';
import type { Period } from '@/domain/period';

import { Card, Icon, muted, useTone } from './components';
import { useHideAmounts } from './data';
import { maskAmounts } from './format';

/** The screen that acts on an insight. `period` scopes "uncategorized" to a month. */
export function insightHref(target: InsightTarget, period?: Pick<Period, 'start' | 'end'>): Href {
  switch (target) {
    case 'budgets':
      return '/budgets';
    case 'assign-surplus':
      return '/goals/assign';
    case 'goals':
      return '/goals';
    case 'recurring':
      return '/recurring';
    case 'subscriptions':
      return '/insights/subscriptions';
    case 'debts':
      return '/debts';
    case 'insurance':
      return '/insurance';
    case 'uncategorized':
      return { pathname: '/transactions', params: period ? { categoryId: 'none', from: period.start, to: period.end } : { categoryId: 'none' } };
  }
}

export function useInsightColor() {
  const theme = useTheme();
  const t = useTone();
  return (tone: Insight['tone']) => ({ warning: t.expense, tip: t.warning, good: t.income, info: theme.colors.primary })[tone];
}

export function InsightCard({ insight, period }: { insight: Insight; period?: Pick<Period, 'start' | 'end'> }) {
  const theme = useTheme();
  const hidden = useHideAmounts();
  const color = useInsightColor()(insight.tone);
  const body = (
    <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={[styles.icon, { backgroundColor: `${color}1F` }]}>
        <Icon name={insight.icon} color={color} size={22} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          {maskAmounts(insight.title, hidden)}
        </Text>
        <Text variant="bodyMedium" style={muted(theme)}>
          {maskAmounts(insight.body, hidden)}
        </Text>
      </View>
      {insight.target ? <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} /> : null}
    </Card>
  );
  if (!insight.target) return body;
  const target = insight.target;
  return (
    <TouchableRipple onPress={() => router.push(insightHref(target, period))} style={{ borderRadius: 20 }} accessibilityRole="button">
      {body}
    </TouchableRipple>
  );
}

const styles = StyleSheet.create({
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
