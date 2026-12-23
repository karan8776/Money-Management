import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { daysElapsed, periodLengthDays, shiftPeriod } from '@/domain/period';
import { daysSinceBackup } from '@/platform/startup';
import { balancesWithMe } from '@/repos/between';
import { buildDashboard } from '@/repos/dashboard';
import { cashFlow, type CashFlow } from '@/repos/forecast';
import { goalViews, lastMonthSurplus } from '@/repos/goals';
import { healthReport } from '@/repos/health';
import { insightsFeed } from '@/repos/insights';
import { pendingCount } from '@/repos/sms-inbox';
import { DEVICE, listMembers, monthStartDay, SETTINGS } from '@/repos/setup';
import { taxNudge, type TaxNudge } from '@/repos/tax';
import { accountIcon } from '@/seed/defaults';
import { balanceText } from '@/ui/between';
import { TrendBars } from '@/ui/charts';
import { Card, CategoryAvatar, EmptyState, Icon, Money, SectionTitle } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { maskAmounts } from '@/ui/format';
import { GoalRow } from '@/ui/goal-card';
import { haptic } from '@/ui/haptics';
import { InsightCard } from '@/ui/insight-card';
import { Badge, Button, Callout, HeroCard, HiddenAware, IconButton, ListGroup, ListRow, Overline, Pressable, StatGroup, StatTile } from '@/ui/kit';
import { enter } from '@/ui/motion';
import { BAND_LABEL, ScoreRing, useHealthColor } from '@/ui/score-ring';
import { useTabBarInset } from '@/ui/tab-bar';
import { useTokens } from '@/ui/theme';
import { alpha, dark, layout, radius, space, type } from '@/ui/tokens';
import { Meter, SegmentBar, topN } from '@/ui/viz';

/** How many days into a month Home shows last month's review. */
const REVIEW_CARD_DAYS = 10;
const SWIPE = 56;

export default function Home() {
  const p = useTokens();
  const bottomInset = useTabBarInset();
  const store = useStore();
  const [offset, setOffset] = useState(0);
  const hidden = useHideAmounts();

  const d = useQuery((s) => buildDashboard(s, today(), offset), [offset]);
  const members = useQuery(listMembers);
  const meName = useQuery((s) => members.find((m) => m.id === s.getDevice(DEVICE.meMemberId))?.name, [members]);
  const familyName = useQuery((s) => s.getFamilySetting(SETTINGS.familyName, 'Family'));
  const backupDays = useQuery(daysSinceBackup);
  const goals = useQuery((s) => goalViews(s, today()).filter((v) => v.plan.status !== 'achieved'));
  const surplus = useQuery((s) => lastMonthSurplus(s, today()));
  const health = useQuery((s) => healthReport(s, today()));
  const cash = useQuery((s) => (offset === 0 ? cashFlow(s, today()) : null), [offset]);
  const tax = useQuery((s) => (offset === 0 ? taxNudge(s, today()) : null), [offset]);
  const healthColor = useHealthColor();
  // Last month's review, for the first days of a new month until it is opened.
  const review = useQuery(
    (s) => {
      if (offset !== 0 || daysElapsed(d.period, today()) > REVIEW_CARD_DAYS) return null;
      if (s.getDevice(DEVICE.reviewSeen) === shiftPeriod(d.period, -1, monthStartDay(s)).start) return null;
      return insightsFeed(s, today()).review;
    },
    [offset, d.period],
  );
  const smsPending = useQuery(pendingCount);
  const owed = useQuery((s) => (offset === 0 ? balancesWithMe(s).filter((b) => b.balance !== 0) : []), [offset]);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const overall = d.budgets.find((b) => b.budget.categoryId === null);
  // Now: the top three, the rest on the Insights screen. Past months have few, so all are shown.
  const insights = offset ? d.insights : d.insights.slice(0, 3);
  const topCats = d.categories.slice(0, 6);
  const memberOf = (id: string | null) => members.find((m) => m.id === id);
  const needsBackup = !bannerDismissed && (backupDays === null || backupDays > 14) && d.totals.expense + d.totals.income > 0;
  const monthGone = offset ? 100 : Math.round((daysElapsed(d.period, today()) / periodLengthDays(d.period)) * 100);
  const inr = (v: number) => (hidden ? '₹ ••••' : formatINR(v));

  const older = () => {
    haptic.select();
    setOffset((o) => o + 1);
  };
  const newer = () => {
    if (offset === 0) return;
    haptic.select();
    setOffset((o) => Math.max(0, o - 1));
  };
  const swipe = usePanGesture({
    activeOffsetX: [-20, 20],
    failOffsetY: [-16, 16],
    onDeactivate: (e) => {
      if (e.translationX > SWIPE) scheduleOnRN(older);
      else if (e.translationX < -SWIPE) scheduleOnRN(newer);
    },
  });

  const catParts = topN(
    d.categories.map((c) => ({ value: c.total, color: c.color, label: c.name })),
    5,
    (value) => ({ value, color: p.outline, label: 'Other' }),
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[type.body, { color: p.inkMuted }]}>{meName ? `Hi ${meName} 👋` : 'Welcome back'}</Text>
            <Text style={[type.display, { color: p.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">
              {familyName}
            </Text>
          </View>
          <IconButton
            icon={hidden ? 'eye-off-outline' : 'eye-outline'}
            mode="tonal"
            feedback="none"
            selected={hidden}
            accessibilityLabel={hidden ? 'Show amounts' : 'Hide amounts'}
            onPress={() => {
              haptic.toggle(!hidden);
              store.setDevice(DEVICE.hideAmounts, hidden ? '0' : '1');
            }}
          />
        </View>

        {/* Alerts */}
        {needsBackup ? (
          <Callout
            tone="warning"
            icon="cloud-upload-outline"
            title={backupDays === null ? 'Back up your data' : `Last backup was ${backupDays} days ago`}
            body={
              backupDays === null
                ? 'Your data lives only on this phone. Save an encrypted backup somewhere safe (Drive, email, computer).'
                : 'Save a fresh one so nothing is lost if the phone is.'
            }
            actions={
              <>
                <Button compact onPress={() => setBannerDismissed(true)}>
                  Later
                </Button>
                <Button compact mode="contained" onPress={() => router.push('/settings/backup')}>
                  Back up now
                </Button>
              </>
            }
          />
        ) : null}

        {smsPending && offset === 0 ? (
          <Pressable onPress={() => router.push('/sms')} accessibilityLabel={`${smsPending} bank SMS to review`} style={[styles.pill, { backgroundColor: p.raised, borderColor: p.hairline }]}>
            <Icon name="message-badge-outline" size={20} color={p.ink} />
            <Text style={[type.titleSm, { color: p.ink, flex: 1, fontSize: 15 }]}>Bank SMS to review</Text>
            <Badge value={smsPending} />
            <Icon name="chevron-right" size={20} color={p.inkFaint} />
          </Pressable>
        ) : null}

        {review ? (
          <LinkCard
            icon="calendar-check-outline"
            accent
            kicker="Month in review"
            title={`Your ${review.label} review is ready`}
            body={`${review.savingsRate !== null ? `Kept ${review.savingsRate}% of income. ` : ''}${
              review.actions.length ? `${review.actions.length === 1 ? 'One thing' : `${review.actions.length} things`} to do this month.` : 'See how the month went.'
            }`}
            onPress={() => router.push('/insights')}
          />
        ) : null}

        {/* Hero: the month at a glance. Swipe it to change months. */}
        <Block i={0}>
          <GestureDetector gesture={swipe}>
            <View>
              <HeroCard>
                <View style={styles.periodRow}>
                  <IconButton icon="chevron-left" size={20} onPress={older} feedback="none" accessibilityLabel="Previous month" />
                  <View style={{ alignItems: 'center', flex: 1 }}>
                    <Text style={[type.label, { color: dark.ink }]}>{d.period.label}</Text>
                    {d.period.rangeLabel !== d.period.label ? <Text style={[type.bodySm, { color: dark.inkMuted }]}>{d.period.rangeLabel}</Text> : null}
                  </View>
                  <IconButton icon="chevron-right" size={20} onPress={newer} feedback="none" disabled={offset === 0} accessibilityLabel="Next month" />
                </View>
                <View style={{ gap: 2 }}>
                  <Overline>{offset ? 'Spent' : 'Spent this month'}</Overline>
                  <HiddenAware text={formatINR(d.totals.expense)} anchor="right" style={{ justifyContent: 'flex-start' }} accessibilityLabel={`Spent ${inr(d.totals.expense)}`} />
                </View>
                {overall ? (
                  <View style={{ gap: 8 }}>
                    <Meter
                      value={overall.status.usedPct}
                      marker={monthGone}
                      color={overall.status.pace === 'exceeded' || overall.status.pace === 'too_fast' ? dark.negative : dark.lime}
                    />
                    <Text style={[type.bodySm, { color: dark.inkMuted }]}>
                      {overall.status.remaining >= 0
                        ? `${inr(overall.status.remaining)} left of budget · about ${inr(overall.status.dailyAllowance)} a day`
                        : `Over the monthly budget by ${inr(-overall.status.remaining)}`}
                    </Text>
                  </View>
                ) : null}
                <View style={[styles.hairline, { backgroundColor: dark.hairline }]} />
                <StatGroup>
                  <StatTile label="In" amount={d.totals.income} kind="income" compact />
                  <StatTile label="Saved" amount={d.totals.net} kind="auto" compact />
                  <StatTile label="Rate" value={d.totals.income > 0 ? `${d.totals.savingsRate}%` : '—'} compact />
                </StatGroup>
              </HeroCard>
            </View>
          </GestureDetector>
        </Block>

        {/* Safe to spend */}
        {cash && (cash.historyDays > 0 || cash.events.length > 0) ? (
          <Block i={1}>
            <ForecastTile cf={cash} />
          </Block>
        ) : null}

        {/* Money between you and another member, while something is owed */}
        {owed.map(({ member: m, balance }) => (
          <LinkCard
            key={m.id}
            icon="account-switch-outline"
            kicker="Between you"
            title={balanceText(m.name, balance, hidden)}
            onPress={() => router.push({ pathname: '/between', params: { memberId: m.id } })}
          />
        ))}

        {/* Insights */}
        {d.insights.length ? (
          <Block i={2}>
            <SectionTitle
              title="For you"
              action={
                offset === 0 ? (
                  <Button compact onPress={() => router.push('/insights')}>
                    {d.insights.length > 3 ? `All ${d.insights.length}` : 'More'}
                  </Button>
                ) : null
              }
            />
            {insights.map((i) => (
              <InsightCard key={i.id} insight={i} period={d.period} />
            ))}
          </Block>
        ) : null}

        {/* Categories */}
        <Block i={3}>
          <SectionTitle title="Where the money went" />
          <Card>
            {topCats.length === 0 ? (
              <EmptyState icon="chart-pie" title="No spending yet" body="Tap + to record your first expense." />
            ) : (
              <View style={{ gap: space.lg }}>
                <SegmentBar parts={catParts} height={12} />
                <View style={{ gap: 2 }}>
                  {topCats.map((c) => {
                    const pct = d.totals.expense ? Math.round((c.total / d.totals.expense) * 100) : 0;
                    return (
                      <Pressable
                        key={c.categoryId ?? 'none'}
                        scaleTo={0.98}
                        accessibilityLabel={`${c.name}, ${pct}%, ${inr(c.total)}`}
                        onPress={() =>
                          router.push({ pathname: '/transactions', params: { categoryId: c.categoryId ?? 'none', from: d.period.start, to: d.period.end } })
                        }
                        style={styles.catRow}
                      >
                        <CategoryAvatar icon={c.icon} color={c.color} size={36} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
                            {c.name}
                          </Text>
                          <Text style={[type.bodySm, { color: p.inkMuted }]}>
                            {pct}% · {c.count} {c.count === 1 ? 'payment' : 'payments'}
                          </Text>
                        </View>
                        <Money value={c.total} variant="bodyMedium" />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}
          </Card>
        </Block>

        {/* Trend */}
        <Block i={4}>
          <SectionTitle title="Last 6 months" />
          <Card>
            <TrendBars data={d.trend} />
          </Card>
        </Block>

        {/* Bento: health and net worth */}
        {offset === 0 ? (
          <Block i={5}>
            <View style={styles.bento}>
              {health.score !== null ? (
                <Pressable onPress={() => router.push('/health')} accessibilityLabel={`Financial health ${health.score}, ${BAND_LABEL[health.band!]}`} style={styles.bentoTile}>
                  <Card style={styles.bentoCard}>
                    <Overline>Health</Overline>
                    <ScoreRing score={health.score} color={healthColor(health.band)} size={76} stroke={8} />
                    <Text style={[type.titleSm, { color: healthColor(health.band) }]}>{BAND_LABEL[health.band!]}</Text>
                  </Card>
                </Pressable>
              ) : null}
              <Pressable onPress={() => router.push('/networth')} accessibilityLabel={`Net worth ${inr(d.netWorth)}`} style={styles.bentoTile}>
                <Card style={styles.bentoCard}>
                  <Overline>Net worth</Overline>
                  <View style={[styles.bentoIcon, { backgroundColor: alpha(p.chartIncome, p.mode === 'dark' ? 0.18 : 0.12) }]}>
                    <Icon name="trending-up" size={26} color={p.positive} />
                  </View>
                  <Money value={d.netWorth} compact style={[type.stat, { color: p.ink }]} />
                </Card>
              </Pressable>
            </View>
            {health.focus ? (
              <Text style={[type.bodySm, { color: p.inkMuted, marginTop: space.sm }]} numberOfLines={2}>
                Focus: {maskAmounts(health.areas.find((a) => a.key === health.focus)!.action, hidden)}
              </Text>
            ) : null}
          </Block>
        ) : null}

        {/* Tax season (December to March) */}
        {tax ? (
          <Block i={6}>
            <TaxCard nudge={tax} />
          </Block>
        ) : null}

        {/* Goals */}
        {goals.length ? (
          <Block i={7}>
            <SectionTitle
              title="Goals"
              action={
                <Button compact onPress={() => router.push('/goals')}>
                  {surplus.unassigned > 0 && offset === 0 ? 'Assign savings' : 'All goals'}
                </Button>
              }
            />
            <Card>
              <View style={{ gap: 4 }}>
                {goals.slice(0, 3).map((v) => (
                  <GoalRow key={v.goal.id} view={v} compact />
                ))}
              </View>
            </Card>
          </Block>
        ) : null}

        {/* Upcoming */}
        {d.upcoming.length ? (
          <Block i={8}>
            <SectionTitle
              title="Coming up"
              action={
                <Button compact onPress={() => router.push('/recurring')}>
                  Manage
                </Button>
              }
            />
            <ListGroup>
              {d.upcoming.slice(0, 5).map((u) => (
                <ListRow
                  key={`${u.rule.id}-${u.date}`}
                  icon={u.overdue ? 'alert-circle-outline' : 'calendar-blank-outline'}
                  danger={u.overdue}
                  title={u.rule.name}
                  description={`${u.overdue ? 'Overdue since ' : ''}${formatDate(u.date, false)}${u.rule.autoPost ? ' · auto' : ''}`}
                  right={<Money value={u.rule.amount} kind={u.rule.kind === 'income' ? 'income' : undefined} signed={u.rule.kind === 'income'} variant="bodyMedium" />}
                />
              ))}
            </ListGroup>
          </Block>
        ) : null}

        {/* Members */}
        {members.length > 1 && d.totals.expense > 0 ? (
          <Block i={9}>
            <SectionTitle title="Who spent" />
            <Card>
              <View style={{ gap: space.md }}>
                <SegmentBar
                  height={12}
                  parts={d.members.map((m) => {
                    const mem = memberOf(m.memberId);
                    return { value: m.total, color: mem?.color ?? p.outline, label: mem?.name ?? 'Not set' };
                  })}
                />
                {d.members
                  .slice()
                  .sort((a, b) => b.total - a.total)
                  .map((m) => {
                    const mem = memberOf(m.memberId);
                    const pct = Math.round((m.total / d.totals.expense) * 100);
                    return (
                      <View key={m.memberId ?? 'none'} style={styles.memberRow}>
                        <View style={[styles.swatch, { backgroundColor: mem?.color ?? p.outline }]} />
                        <Text style={[type.body, { color: p.ink, flex: 1 }]} numberOfLines={1}>
                          {mem ? `${mem.emoji} ${mem.name}` : 'Not set'}
                        </Text>
                        <Text style={[type.bodySm, { color: p.inkMuted }]}>{pct}%</Text>
                        <Money value={m.total} variant="bodyMedium" style={{ minWidth: 84, textAlign: 'right' }} />
                      </View>
                    );
                  })}
              </View>
            </Card>
          </Block>
        ) : null}

        {/* Accounts */}
        <Block i={10}>
          <SectionTitle
            title="Accounts"
            action={
              <Button compact onPress={() => router.push('/accounts')}>
                Manage
              </Button>
            }
          />
          <ListGroup>
            {d.balances.map((b) => (
              <ListRow
                key={b.account.id}
                icon={accountIcon(b.account.type)}
                title={`${b.account.name}${b.account.isPrivate ? '  🔒' : ''}`}
                description={b.account.type === 'credit_card' ? (b.balance < 0 ? 'Amount due' : 'No dues') : b.account.type.replace('_', ' ')}
                onPress={() => router.push({ pathname: '/transactions', params: { accountId: b.account.id } })}
                right={<Money value={b.value} kind={b.value < 0 ? 'expense' : undefined} variant="bodyMedium" />}
                chevron={false}
              />
            ))}
            <ListRow
              icon="scale-balance"
              title="Net worth"
              onPress={() => router.push('/networth')}
              right={<Money value={d.netWorth} style={[type.stat, { fontSize: 18, lineHeight: 24, color: p.ink }]} />}
              chevron
            />
          </ListGroup>
        </Block>

        <Text style={[type.bodySm, { color: p.inkFaint, textAlign: 'center', marginTop: space.sm }]}>
          Insights are general guidance, not professional financial advice.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );

}

/** A section that rises in on first mount, staggered by `i`. */
function Block({ i, children }: { i: number; children: ReactNode }) {
  return (
    <Animated.View entering={enter(i)} style={styles.block}>
      {children}
    </Animated.View>
  );
}

/** A pressable card: icon tile · kicker · title · body · chevron. */
function LinkCard({ icon, kicker, title, body, onPress, color, accent }: { icon: string; kicker?: string; title: string; body?: string; onPress: () => void; color?: string; accent?: boolean }) {
  const p = useTokens();
  const c = color ?? (accent ? (p.mode === 'dark' ? p.lime : p.link) : p.ink);
  return (
    <Pressable onPress={onPress} scaleTo={0.98} accessibilityLabel={[kicker, title, body].filter(Boolean).join('. ')}>
      <Card style={[styles.linkCard, accent && { borderColor: alpha(p.lime, p.mode === 'dark' ? 0.4 : 1), borderWidth: 1 }]}>
        <View style={[styles.linkIcon, { backgroundColor: accent ? alpha(p.lime, p.mode === 'dark' ? 0.14 : 0.5) : alpha(c, 0.12) }]}>
          <Icon name={icon} color={accent && p.mode === 'light' ? p.ink : c} size={22} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          {kicker ? <Overline>{kicker}</Overline> : null}
          <Text style={[type.titleSm, { color: p.ink }]}>{title}</Text>
          {body ? (
            <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={2}>
              {body}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron-right" size={20} color={p.inkFaint} />
      </Card>
    </Pressable>
  );
}

function ForecastTile({ cf }: { cf: CashFlow }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const f = cf.forecast;
  const last = formatDate(cf.lastDay, false);
  const color = f.status === 'short' ? p.negative : f.status === 'tight' ? p.warning : p.positive;
  const subtitle =
    f.status === 'short'
      ? `May run short around ${formatDate(f.lowest.date, false)}`
      : f.safeToday !== null
        ? `Expected on ${last}: ${hidden ? '₹ ••••' : formatINR(f.endBalance, { compact: true })}`
        : 'Set what to keep at month end';
  return (
    <Pressable onPress={() => router.push('/forecast')} scaleTo={0.98} accessibilityLabel="Cash-flow forecast">
      <Card style={[styles.linkCard, f.status !== 'ok' && { borderColor: color, borderWidth: 1 }]}>
        <View style={{ flex: 1, gap: 4 }}>
          <Overline>{f.safeToday !== null ? 'Safe to spend today' : `Expected on ${last}`}</Overline>
          <Money value={f.safeToday ?? f.endBalance} style={[type.headline, { color: p.ink }]} />
          <View style={[styles.row, { gap: 6 }]}>
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text style={[type.bodySm, { color: f.status === 'ok' ? p.inkMuted : color, flex: 1 }]} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </View>
        <View style={[styles.linkIcon, { backgroundColor: alpha(color, 0.14) }]}>
          <Icon name={f.status === 'short' ? 'alert-circle-outline' : 'wallet-outline'} color={color} size={22} />
        </View>
      </Card>
    </Pressable>
  );
}

function TaxCard({ nudge: n }: { nudge: TaxNudge }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const inr = (v: number) => (hidden ? '₹ ••••' : formatINR(v));
  const left = n.daysLeft > 0 ? ` · ${n.daysLeft} days left` : '';
  const [title, body] =
    n.kind === 'invest'
      ? [`Invest ${inr(n.amount)} more by 31 March`, `Saves ${n.name} ${inr(n.saves)} in tax under the old regime${left}`]
      : n.kind === 'switch'
        ? [`The other regime saves ${n.name} ${inr(n.saves)}`, `Tell your employer, or choose it when you file${left}`]
        : ['Old or new tax regime?', `See which costs less, and what’s worth investing before 31 March${left}`];
  return (
    <LinkCard
      icon="file-percent-outline"
      kicker="Tax"
      title={title}
      body={body}
      color={n.kind === 'setup' ? undefined : p.positive}
      onPress={() => router.push(n.kind === 'setup' ? '/tax' : { pathname: '/tax/member', params: { id: n.memberId } })}
    />
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.lg, maxWidth: layout.maxWidth, alignSelf: 'center', width: '100%' },
  block: { gap: space.md },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.xs },
  pill: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, height: 52, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  periodRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: -10, marginTop: -10 },
  hairline: { height: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center' },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  bento: { flexDirection: 'row', gap: layout.gutter },
  bentoTile: { flex: 1 },
  bentoCard: { flex: 1, alignItems: 'flex-start', gap: space.md, minHeight: 170 },
  bentoIcon: { width: 76, height: 76, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  linkCard: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  linkIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
