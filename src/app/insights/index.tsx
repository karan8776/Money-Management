import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { ONE_OFF_LIMIT, summarizeSubscriptions, type Creep, type WeekdayPattern } from '@/domain/patterns';
import type { MonthReview } from '@/domain/review';
import { buildDashboard } from '@/repos/dashboard';
import { insightsFeed, PATTERN_DAYS } from '@/repos/insights';
import { DEVICE } from '@/repos/setup';
import { EmptyState, Icon, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { maskAmounts } from '@/ui/format';
import { InsightCard, insightHref } from '@/ui/insight-card';
import { Button, HeroCard, IconTile, ListGroup, ListRow, Overline, Pressable, Section, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, radius, space, type } from '@/ui/tokens';

/** Highlight colors inside the review's hero card, which is always dark. */
const HERO_TONE = { warning: dark.negative, tip: dark.warning, good: dark.positive, info: dark.ink } as const;

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function Insights() {
  const p = useTokens();
  const store = useStore();
  const hidden = useHideAmounts();
  const todayISO = today();
  const feed = useQuery((s) => insightsFeed(s, todayISO), [todayISO]);
  const dash = useQuery((s) => buildDashboard(s, todayISO), [todayISO]);
  const subs = summarizeSubscriptions(feed.subscriptions);
  const money = (n: number, compact = false) => (hidden ? '₹ ••••' : formatINR(n, { compact }));

  // Opening the review hides its card on Home until next month.
  const reviewStart = feed.reviewPeriod.start;
  const hasReview = !!feed.review;
  useEffect(() => {
    if (hasReview) store.setDevice(DEVICE.reviewSeen, reviewStart);
  }, [store, reviewStart, hasReview]);

  const nothing = !feed.review && !dash.insights.length && !feed.weekday && !feed.creep && !feed.subscriptions.length;

  const accent = p.mode === 'dark' ? p.lime : p.link;
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Insights' }} />

      {nothing ? (
        <Section>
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
        </Section>
      ) : null}

      {feed.review ? <ReviewCard review={feed.review} period={feed.reviewPeriod} hidden={hidden} /> : null}

      {dash.insights.length ? (
        <View style={styles.group}>
          <Overline style={styles.overline}>Insights for you</Overline>
          {dash.insights.map((i) => (
            <InsightCard key={i.id} insight={i} period={dash.period} />
          ))}
        </View>
      ) : null}

      {feed.weekday || feed.concentration?.top.length || feed.creep ? (
        <View style={styles.group}>
          <Overline style={styles.overline}>{`Patterns · last ${Math.round(PATTERN_DAYS / 30)} months`}</Overline>
          {feed.weekday ? <WeekdayCard w={feed.weekday} money={money} /> : null}

          {feed.concentration?.top.length ? (
            <Section>
              <CardHead title="Where everyday money goes" sub={`${money(feed.concentration.perMonth)} a month of everyday spending`} />
              {feed.concentration.top.map((m) => (
                <View key={m.name} style={{ gap: space.xs }}>
                  <View style={styles.between}>
                    <Text style={[type.body, { color: p.ink, fontWeight: '600', flex: 1 }]} numberOfLines={1}>
                      {m.name}
                    </Text>
                    <Text style={[type.body, { color: p.ink }]}>{money(m.perMonth)}/mo</Text>
                  </View>
                  <View style={[styles.row, { gap: space.sm }]}>
                    <View style={{ flex: 1 }}>
                      <ProgressBar value={m.share * 100} color={accent} height={6} />
                    </View>
                    <Text style={[type.bodySm, { color: p.inkMuted, width: 76, textAlign: 'right' }]}>
                      {Math.round(m.share * 100)}% · {m.count}×
                    </Text>
                  </View>
                </View>
              ))}
            </Section>
          ) : null}

          {feed.creep ? <CreepCard c={feed.creep} money={money} /> : null}
        </View>
      ) : null}

      <ListGroup title="Subscriptions">
        <ListRow
          left={<IconTile icon="television-play" />}
          title={
            subs.active.length
              ? `${subs.active.length} active · ${money(subs.monthly)} a month`
              : feed.subscriptions.length
                ? 'None active'
                : 'None found yet'
          }
          description={
            subs.active.length
              ? subs.unreviewed.length
                ? `${subs.unreviewed.length} to check: still using ${subs.unreviewed.length > 1 ? 'them' : 'it'}?`
                : `All checked · ${money(subs.yearly)} a year`
              : 'Streaming, music, cloud and memberships show up here.'
          }
          onPress={() => router.push('/insights/subscriptions')}
        />
      </ListGroup>

      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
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

function CardHead({ title, sub }: { title: string; sub: string }) {
  const p = useTokens();
  return (
    <View style={{ gap: 2 }}>
      <Text style={[type.titleSm, { color: p.ink }]}>{title}</Text>
      <Text style={[type.bodySm, { color: p.inkMuted }]}>{sub}</Text>
    </View>
  );
}

function ReviewCard({ review, period, hidden }: { review: MonthReview; period: { start: string; end: string }; hidden: boolean }) {
  return (
    <HeroCard>
      <View style={{ gap: space.lg }}>
        <View style={{ gap: 2 }}>
          <Overline color={dark.inkMuted}>Month in review</Overline>
          <Text style={[type.headline, { color: dark.ink }]}>{review.label}</Text>
        </View>
        <StatGroup>
          <StatTile label="Income" amount={review.income} kind="income" compact />
          <StatTile label="Spent" amount={review.expense} kind="expense" compact />
          <StatTile
            label="Kept"
            value={
              <Text style={[type.stat, { fontSize: 17, color: review.saved >= 0 ? dark.positive : dark.negative }]}>
                {review.savingsRate === null ? '—' : `${review.savingsRate}%`}
              </Text>
            }
            compact
          />
        </StatGroup>
        <View style={{ gap: space.sm }}>
          {review.highlights.map((h) => (
            <View key={h.text} style={[styles.row, { gap: space.md, alignItems: 'flex-start' }]}>
              <Icon name={h.icon} size={18} color={HERO_TONE[h.tone]} />
              <Text style={[type.bodySm, { flex: 1, color: dark.ink }]}>{maskAmounts(h.text, hidden)}</Text>
            </View>
          ))}
        </View>
        {review.actions.length ? (
          <View style={[styles.actions, { backgroundColor: dark.raised }]}>
            <Text style={[type.titleSm, { color: dark.ink, paddingHorizontal: space.md, paddingTop: space.md }]}>
              {review.actions.length === 1 ? 'One thing to do this month' : `${review.actions.length} things to do this month`}
            </Text>
            {review.actions.map((a, i) => {
              const target = a.target;
              const row = (
                <>
                  <View style={[styles.number, { backgroundColor: dark.lime }]}>
                    <Text style={[type.label, { color: dark.onLime }]}>{i + 1}</Text>
                  </View>
                  <Text style={[type.body, { flex: 1, color: dark.ink }]}>{maskAmounts(a.text, hidden)}</Text>
                  {target ? <Icon name="chevron-right" size={20} color={dark.inkMuted} /> : null}
                </>
              );
              return target ? (
                <Pressable
                  key={a.id}
                  onPress={() => router.push(insightHref(target, period))}
                  scaleTo={0.985}
                  style={[styles.row, styles.actionRow]}
                  accessibilityRole="button"
                >
                  {row}
                </Pressable>
              ) : (
                <View key={a.id} style={[styles.row, styles.actionRow]}>
                  {row}
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    </HeroCard>
  );
}

function WeekdayCard({ w, money }: { w: WeekdayPattern; money: (p: number, compact?: boolean) => string }) {
  const p = useTokens();
  const max = Math.max(...w.byDay, 1);
  const weekday = p.mode === 'dark' ? p.chartTransfer : p.link;
  return (
    <Section>
      <CardHead title="Weekends vs weekdays" sub={`${money(w.weekendPerDay)} a day on weekends · ${money(w.weekdayPerDay)} on weekdays`} />
      <View style={styles.bars} accessibilityLabel="Average spending by day of the week">
        {w.byDay.map((v, i) => (
          <View key={DAYS[i]} style={styles.barCol}>
            <Text style={[type.bodySm, { color: p.inkMuted, fontSize: 10 }]} numberOfLines={1}>
              {money(v, true)}
            </Text>
            <View style={[styles.barTrack, { backgroundColor: p.track }]}>
              <View style={{ height: `${Math.max(3, (v / max) * 100)}%`, backgroundColor: i >= 5 ? p.warning : weekday, borderRadius: 6 }} />
            </View>
            <Text style={[type.bodySm, { color: p.inkMuted, fontSize: 11 }]}>{DAYS[i]}</Text>
          </View>
        ))}
      </View>
      <Text style={[type.bodySm, { color: p.inkMuted }]}>
        {w.extraPerMonth > 0
          ? `Weekends cost ${money(w.extraPerMonth)} a month more than weekdays would.${w.drivers.length ? ` Mostly ${w.drivers.map((d) => d.name).join(' and ')}.` : ''}`
          : 'Weekends cost no more than weekdays. Nice and steady.'}
      </Text>
    </Section>
  );
}

const CREEP_TEXT: Record<Creep['status'], string> = {
  creep: 'Spending is rising with income.',
  drift: 'Spending is rising without a raise.',
  kept: 'You kept most of your raise.',
  steady: 'Income and spending are steady.',
};

function CreepCard({ c, money }: { c: Creep; money: (p: number, compact?: boolean) => string }) {
  const p = useTokens();
  const good = c.status === 'kept' || c.status === 'steady';
  const color = good ? p.positive : p.negative;
  const change = (n: number) => `${n >= 0 ? '+' : '−'}${money(Math.abs(n))}`;
  return (
    <Section>
      <CardHead title="Income vs spending" sub={`Monthly averages, ${c.recentLabel} vs ${c.earlierLabel}`} />
      {(
        [
          ['Income', c.incomeBefore, c.incomeNow, c.incomeChange],
          ['Spending', c.spendingBefore, c.spendingNow, c.spendingChange],
        ] as const
      ).map(([label, before, now, diff]) => (
        <View key={label} style={styles.between}>
          <Text style={[type.body, { color: p.ink, fontWeight: '600', width: 80 }]}>{label}</Text>
          <Text style={[type.bodySm, { color: p.inkMuted, flex: 1, textAlign: 'right' }]}>
            {money(before)} → {money(now)}
          </Text>
          <Text style={[type.amount, { color: p.ink, width: 96, textAlign: 'right' }]}>{change(diff)}</Text>
        </View>
      ))}
      <View style={[styles.row, { gap: space.sm }]}>
        <Icon name={good ? 'check-circle-outline' : 'alert-outline'} size={18} color={color} />
        <Text style={[type.body, { flex: 1, color }]}>
          {CREEP_TEXT[c.status]}
          {c.keptOfRaise !== null ? ` ${Math.round(c.keptOfRaise * 100)}% of the raise is being saved.` : ''}
        </Text>
      </View>
      {c.rises.length ? (
        <Text style={[type.bodySm, { color: p.inkMuted }]}>Grew the most: {c.rises.map((r) => `${r.name} ${change(r.change)}`).join(' · ')}</Text>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  group: { gap: space.md },
  overline: { marginLeft: space.xs },
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  actions: { borderRadius: radius.md, overflow: 'hidden' },
  actionRow: { gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md },
  number: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  bars: { flexDirection: 'row', gap: 6, height: 140, alignItems: 'flex-end' },
  barCol: { flex: 1, alignItems: 'center', gap: 4, height: '100%' },
  barTrack: { flex: 1, width: '70%', borderRadius: 6, justifyContent: 'flex-end', overflow: 'hidden' },
});
