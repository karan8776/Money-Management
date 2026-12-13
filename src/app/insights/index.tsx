import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { ONE_OFF_LIMIT, summarizeSubscriptions, type Creep, type WeekdayPattern } from '@/domain/patterns';
import type { MonthReview } from '@/domain/review';
import { buildDashboard } from '@/repos/dashboard';
import { insightsFeed, PATTERN_DAYS } from '@/repos/insights';
import { DEVICE } from '@/repos/setup';
import { Card, EmptyState, Icon, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { maskAmounts } from '@/ui/format';
import { InsightCard, insightHref, useInsightColor } from '@/ui/insight-card';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function Insights() {
  const theme = useTheme();
  const store = useStore();
  const hidden = useHideAmounts();
  const todayISO = today();
  const feed = useQuery((s) => insightsFeed(s, todayISO), [todayISO]);
  const dash = useQuery((s) => buildDashboard(s, todayISO), [todayISO]);
  const subs = summarizeSubscriptions(feed.subscriptions);
  const money = (p: number, compact = false) => (hidden ? '₹ ••••' : formatINR(p, { compact }));

  // Opening the review hides its card on Home until next month.
  const reviewStart = feed.reviewPeriod.start;
  const hasReview = !!feed.review;
  useEffect(() => {
    if (hasReview) store.setDevice(DEVICE.reviewSeen, reviewStart);
  }, [store, reviewStart, hasReview]);

  const nothing = !feed.review && !dash.insights.length && !feed.weekday && !feed.creep && !feed.subscriptions.length;

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Insights' }} />

      {nothing ? (
        <Card>
          <EmptyState
            icon="lightbulb-on-outline"
            title="Insights need a little history"
            body="Record a few weeks of spending, or import a bank statement. Insights then point out weekend habits, the shops that take the most, raises that get spent, and subscriptions you may not need."
            action={
              <Button mode="contained" icon="bank-transfer-in" onPress={() => router.push('/import/statement')}>
                Import a statement
              </Button>
            }
          />
        </Card>
      ) : null}

      {feed.review ? <ReviewCard review={feed.review} period={feed.reviewPeriod} hidden={hidden} /> : null}

      {dash.insights.length ? (
        <>
          <SectionTitle title="Insights for you" />
          {dash.insights.map((i) => (
            <InsightCard key={i.id} insight={i} period={dash.period} />
          ))}
        </>
      ) : null}

      {feed.weekday || feed.concentration?.top.length || feed.creep ? (
        <SectionTitle title={`Patterns · last ${Math.round(PATTERN_DAYS / 30)} months`} />
      ) : null}

      {feed.weekday ? <WeekdayCard w={feed.weekday} money={money} /> : null}

      {feed.concentration?.top.length ? (
        <Card style={{ gap: 12 }}>
          <View>
            <Text variant="titleSmall" style={{ fontWeight: '700' }}>
              Where everyday money goes
            </Text>
            <Text variant="bodySmall" style={muted(theme)}>
              {money(feed.concentration.perMonth)} a month of everyday spending
            </Text>
          </View>
          {feed.concentration.top.map((m) => (
            <View key={m.name} style={{ gap: 4 }}>
              <View style={styles.between}>
                <Text variant="bodyMedium" style={{ fontWeight: '600', flex: 1 }} numberOfLines={1}>
                  {m.name}
                </Text>
                <Text variant="bodyMedium">{money(m.perMonth)}/mo</Text>
              </View>
              <View style={[styles.row, { gap: 8 }]}>
                <View style={{ flex: 1 }}>
                  <ProgressBar value={m.share * 100} color={theme.colors.primary} />
                </View>
                <Text variant="labelSmall" style={[muted(theme), { width: 76, textAlign: 'right' }]}>
                  {Math.round(m.share * 100)}% · {m.count}×
                </Text>
              </View>
            </View>
          ))}
        </Card>
      ) : null}

      {feed.creep ? <CreepCard c={feed.creep} money={money} /> : null}

      <SectionTitle title="Subscriptions" />
      <TouchableRipple onPress={() => router.push('/insights/subscriptions')} style={{ borderRadius: 20 }} accessibilityRole="button">
        <Card style={[styles.row, { gap: 12 }]}>
          <View style={[styles.badge, { backgroundColor: theme.colors.primaryContainer }]}>
            <Icon name="television-play" color={theme.colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
              {subs.active.length
                ? `${subs.active.length} active · ${money(subs.monthly)} a month`
                : feed.subscriptions.length
                  ? 'None active'
                  : 'None found yet'}
            </Text>
            <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
              {subs.active.length
                ? subs.unreviewed.length
                  ? `${subs.unreviewed.length} to check: still using ${subs.unreviewed.length > 1 ? 'them' : 'it'}?`
                  : `All checked · ${money(subs.yearly)} a year`
                : 'Streaming, music, cloud and memberships show up here.'}
            </Text>
          </View>
          <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
        </Card>
      </TouchableRipple>

      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4, marginTop: 8 }]}>
        {maskAmounts(
          `Patterns use everyday spending over the last ${PATTERN_DAYS} days: rent, EMIs, bills, fees, insurance, investments, auto-posted ` +
            `recurring items and single spends of ${formatINR(ONE_OFF_LIMIT)} or more are left out. Everything is worked out on this phone. ` +
            'This is general guidance, not financial advice.',
          hidden,
        )}
      </Text>
    </ScrollView>
  );
}

function ReviewCard({ review, period, hidden }: { review: MonthReview; period: { start: string; end: string }; hidden: boolean }) {
  const theme = useTheme();
  const t = useTone();
  const toneColor = useInsightColor();
  const on = theme.colors.onPrimaryContainer;
  return (
    <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 14 }}>
      <Text variant="titleMedium" style={{ fontWeight: '800', color: on }}>
        {review.label} in review
      </Text>
      <View style={[styles.row, { gap: 8 }]}>
        <Stat label="Income" value={review.income} color={on} />
        <Stat label="Spent" value={review.expense} color={on} />
        <View style={{ flex: 1 }}>
          <Text variant="labelMedium" style={{ color: on, opacity: 0.8 }}>
            Kept
          </Text>
          <Text variant="titleMedium" style={{ fontWeight: '700', color: theme.dark ? (review.saved >= 0 ? t.income : t.expense) : on }}>
            {review.savingsRate === null ? '—' : `${review.savingsRate}%`}
          </Text>
        </View>
      </View>
      <View style={{ gap: 8 }}>
        {review.highlights.map((h) => (
          <View key={h.text} style={[styles.row, { gap: 10, alignItems: 'flex-start' }]}>
            <Icon name={h.icon} size={18} color={h.tone === 'info' ? on : toneColor(h.tone)} />
            <Text variant="bodyMedium" style={{ flex: 1, color: on }}>
              {maskAmounts(h.text, hidden)}
            </Text>
          </View>
        ))}
      </View>
      {review.actions.length ? (
        <View style={[styles.actions, { backgroundColor: theme.colors.surface }]}>
          <Text variant="titleSmall" style={{ fontWeight: '700', paddingHorizontal: 12, paddingTop: 12 }}>
            {review.actions.length === 1 ? 'One thing to do this month' : `${review.actions.length} things to do this month`}
          </Text>
          {review.actions.map((a, i) => {
            const target = a.target;
            const row = (
              <View style={[styles.row, styles.actionRow]}>
                <View style={[styles.number, { backgroundColor: theme.colors.primary }]}>
                  <Text variant="labelLarge" style={{ color: theme.colors.onPrimary, fontWeight: '700' }}>
                    {i + 1}
                  </Text>
                </View>
                <Text variant="bodyMedium" style={{ flex: 1 }}>
                  {maskAmounts(a.text, hidden)}
                </Text>
                {target ? <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} /> : null}
              </View>
            );
            return target ? (
              <TouchableRipple key={a.id} onPress={() => router.push(insightHref(target, period))} accessibilityRole="button">
                {row}
              </TouchableRipple>
            ) : (
              <View key={a.id}>{row}</View>
            );
          })}
        </View>
      ) : null}
    </Card>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelMedium" style={{ color, opacity: 0.8 }}>
        {label}
      </Text>
      <Money value={value} compact variant="titleMedium" style={{ fontWeight: '700', color }} />
    </View>
  );
}

function WeekdayCard({ w, money }: { w: WeekdayPattern; money: (p: number, compact?: boolean) => string }) {
  const theme = useTheme();
  const t = useTone();
  const max = Math.max(...w.byDay, 1);
  return (
    <Card style={{ gap: 12 }}>
      <View>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          Weekends vs weekdays
        </Text>
        <Text variant="bodySmall" style={muted(theme)}>
          {money(w.weekendPerDay)} a day on weekends · {money(w.weekdayPerDay)} on weekdays
        </Text>
      </View>
      <View style={styles.bars} accessibilityLabel="Average spending by day of the week">
        {w.byDay.map((v, i) => (
          <View key={DAYS[i]} style={styles.barCol}>
            <Text variant="labelSmall" style={[muted(theme), { fontSize: 10 }]} numberOfLines={1}>
              {money(v, true)}
            </Text>
            <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceVariant }]}>
              <View style={{ height: `${Math.max(3, (v / max) * 100)}%`, backgroundColor: i >= 5 ? t.warning : theme.colors.primary, borderRadius: 6 }} />
            </View>
            <Text variant="labelSmall" style={muted(theme)}>
              {DAYS[i]}
            </Text>
          </View>
        ))}
      </View>
      {w.extraPerMonth > 0 ? (
        <Text variant="bodyMedium" style={muted(theme)}>
          Weekends cost {money(w.extraPerMonth)} a month more than weekdays would.
          {w.drivers.length ? ` Mostly ${w.drivers.map((d) => d.name).join(' and ')}.` : ''}
        </Text>
      ) : (
        <Text variant="bodyMedium" style={muted(theme)}>
          Weekends cost no more than weekdays. Nice and steady.
        </Text>
      )}
    </Card>
  );
}

const CREEP_TEXT: Record<Creep['status'], string> = {
  creep: 'Spending is rising with income.',
  drift: 'Spending is rising without a raise.',
  kept: 'You kept most of your raise.',
  steady: 'Income and spending are steady.',
};

function CreepCard({ c, money }: { c: Creep; money: (p: number, compact?: boolean) => string }) {
  const theme = useTheme();
  const t = useTone();
  const color = c.status === 'kept' || c.status === 'steady' ? t.income : t.expense;
  const change = (p: number) => `${p >= 0 ? '+' : '−'}${money(Math.abs(p))}`;
  return (
    <Card style={{ gap: 12 }}>
      <View>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          Income vs spending
        </Text>
        <Text variant="bodySmall" style={muted(theme)}>
          Monthly averages, {c.recentLabel} vs {c.earlierLabel}
        </Text>
      </View>
      {(
        [
          ['Income', c.incomeBefore, c.incomeNow, c.incomeChange],
          ['Spending', c.spendingBefore, c.spendingNow, c.spendingChange],
        ] as const
      ).map(([label, before, now, diff]) => (
        <View key={label} style={styles.between}>
          <Text variant="bodyMedium" style={{ fontWeight: '600', width: 80 }}>
            {label}
          </Text>
          <Text variant="bodyMedium" style={[muted(theme), { flex: 1, textAlign: 'right' }]}>
            {money(before)} → {money(now)}
          </Text>
          <Text variant="bodyMedium" style={{ width: 96, textAlign: 'right', fontWeight: '600' }}>
            {change(diff)}
          </Text>
        </View>
      ))}
      <View style={[styles.row, { gap: 8 }]}>
        <Icon name={c.status === 'kept' || c.status === 'steady' ? 'check-circle-outline' : 'alert-outline'} size={18} color={color} />
        <Text variant="bodyMedium" style={{ flex: 1, color }}>
          {CREEP_TEXT[c.status]}
          {c.keptOfRaise !== null ? ` ${Math.round(c.keptOfRaise * 100)}% of the raise is being saved.` : ''}
        </Text>
      </View>
      {c.rises.length ? (
        <Text variant="bodySmall" style={muted(theme)}>
          Grew the most: {c.rises.map((r) => `${r.name} ${change(r.change)}`).join(' · ')}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  actions: { borderRadius: 16, overflow: 'hidden' },
  actionRow: { gap: 12, paddingHorizontal: 12, paddingVertical: 12 },
  number: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  bars: { flexDirection: 'row', gap: 6, height: 140, alignItems: 'flex-end' },
  barCol: { flex: 1, alignItems: 'center', gap: 4, height: '100%' },
  barTrack: { flex: 1, width: '70%', borderRadius: 6, justifyContent: 'flex-end', overflow: 'hidden' },
});
