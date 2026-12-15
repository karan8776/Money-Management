import { router, type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import type { Insight, InsightTarget } from '@/domain/insights';
import type { Period } from '@/domain/period';

import { Icon } from './components';
import { useHideAmounts } from './data';
import { maskAmounts } from './format';
import { Pressable, wash } from './kit';
import { useTokens } from './theme';
import { radius, space, type } from './tokens';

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
  const p = useTokens();
  return (tone: Insight['tone']) => ({ warning: p.negative, tip: p.warning, good: p.positive, info: p.mode === 'dark' ? p.lime : p.link })[tone];
}

export function InsightCard({ insight, period }: { insight: Insight; period?: Pick<Period, 'start' | 'end'> }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const color = useInsightColor()(insight.tone);
  const target = insight.target;
  const content = (
    <>
      <View style={[styles.icon, { backgroundColor: wash(color, p.mode) }]}>
        <Icon name={insight.icon} color={color} size={22} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.titleSm, { color: p.ink }]}>{maskAmounts(insight.title, hidden)}</Text>
        <Text style={[type.bodySm, { color: p.inkMuted }]}>{maskAmounts(insight.body, hidden)}</Text>
      </View>
      {target ? <Icon name="chevron-right" size={20} color={p.inkFaint} /> : null}
    </>
  );
  const box = [styles.card, { backgroundColor: p.surface, borderColor: p.hairline }];
  if (!target) return <View style={box}>{content}</View>;
  return (
    <Pressable onPress={() => router.push(insightHref(target, period))} scaleTo={0.985} style={box} accessibilityRole="button">
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
