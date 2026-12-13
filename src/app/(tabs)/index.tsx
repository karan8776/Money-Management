import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Banner, FAB, IconButton, Text, TouchableRipple, useTheme } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { daysElapsed, shiftPeriod } from '@/domain/period';
import { daysSinceBackup } from '@/platform/startup';
import { buildDashboard } from '@/repos/dashboard';
import { cashFlow, type CashFlow } from '@/repos/forecast';
import { goalViews, lastMonthSurplus } from '@/repos/goals';
import { healthReport } from '@/repos/health';
import { insightsFeed } from '@/repos/insights';
import { pendingCount } from '@/repos/sms-inbox';
import { taxNudge, type TaxNudge } from '@/repos/tax';
import { DEVICE, listMembers, monthStartDay, SETTINGS } from '@/repos/setup';
import { accountIcon } from '@/seed/defaults';
import { Donut, TrendBars } from '@/ui/charts';
import { Card, CategoryAvatar, EmptyState, Icon, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { GoalRow } from '@/ui/goal-card';
import { maskAmounts } from '@/ui/format';
import { InsightCard } from '@/ui/insight-card';
import { BAND_LABEL, ScoreRing, useHealthColor } from '@/ui/score-ring';

export default function Home() {
  const theme = useTheme();
  const store = useStore();
  const t = useTone();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, 720) - 32;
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
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const overall = d.budgets.find((b) => b.budget.categoryId === null);
  // Now: the top three, the rest on the Insights screen. Past months have few, so all are shown.
  const insights = offset ? d.insights : d.insights.slice(0, 3);
  const topCats = d.categories.slice(0, 6);
  const memberName = (id: string | null) => members.find((m) => m.id === id);
  const needsBackup = !bannerDismissed && (backupDays === null || backupDays > 14) && d.totals.expense + d.totals.income > 0;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScrollView contentContainerStyle={[styles.screen, { maxWidth: 720, alignSelf: 'center', width: '100%' }]}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyMedium" style={muted(theme)}>
              {meName ? `Hi ${meName} 👋` : familyName}
            </Text>
            <Text variant="headlineSmall" style={{ fontWeight: '800' }}>
              {familyName}
            </Text>
          </View>
          <IconButton
            icon={hidden ? 'eye-off-outline' : 'eye-outline'}
            accessibilityLabel={hidden ? 'Show amounts' : 'Hide amounts'}
            onPress={() => store.setDevice(DEVICE.hideAmounts, hidden ? '0' : '1')}
          />
        </View>

        <Banner
          visible={needsBackup}
          icon="cloud-upload-outline"
          actions={[
            { label: 'Later', onPress: () => setBannerDismissed(true) },
            { label: 'Back up now', onPress: () => router.push('/settings/backup') },
          ]}
          style={{ borderRadius: 16 }}
        >
          {backupDays === null
            ? 'Your data lives only on this phone. Save an encrypted backup somewhere safe (Drive, email, computer).'
            : `Last backup was ${backupDays} days ago. Save a fresh one so nothing is lost if the phone is.`}
        </Banner>

        {smsPending && offset === 0 ? (
          <TouchableRipple onPress={() => router.push('/sms')} style={{ borderRadius: 20 }} accessibilityLabel="Bank SMS to review">
            <Card style={styles.smsCard}>
              <Icon name="message-badge-outline" color={theme.colors.primary} />
              <Text variant="bodyMedium" style={{ flex: 1, fontWeight: '600' }}>
                {`${smsPending} bank SMS to review`}
              </Text>
              <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
            </Card>
          </TouchableRipple>
        ) : null}

        {/* Period switcher + hero */}
        <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
          <View style={styles.periodRow}>
            <IconButton icon="chevron-left" size={20} onPress={() => setOffset((o) => o + 1)} accessibilityLabel="Previous month" />
            <Text variant="titleSmall" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer }}>
              {d.period.rangeLabel === d.period.label ? d.period.label : `${d.period.label} · ${d.period.rangeLabel}`}
            </Text>
            <IconButton
              icon="chevron-right"
              size={20}
              disabled={offset === 0}
              onPress={() => setOffset((o) => Math.max(0, o - 1))}
              accessibilityLabel="Next month"
            />
          </View>
          <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
            Spent
          </Text>
          <Money value={d.totals.expense} variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
          {overall ? (
            <View style={{ gap: 6, marginTop: 8 }}>
              <ProgressBar
                value={overall.status.usedPct}
                color={overall.status.pace === 'exceeded' || overall.status.pace === 'too_fast' ? t.expense : theme.colors.primary}
                track={`${theme.colors.onPrimaryContainer}22`}
              />
              <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
                {overall.status.remaining >= 0
                  ? `${hidden ? '••••' : formatINR(overall.status.remaining)} left of budget · about ${
                      hidden ? '••••' : formatINR(overall.status.dailyAllowance)
                    } a day`
                  : 'Over the monthly budget'}
              </Text>
            </View>
          ) : null}
          <View style={styles.heroStats}>
            <HeroStat label="Income" value={d.totals.income} color={t.income} />
            <HeroStat label="Saved" value={d.totals.net} color={d.totals.net >= 0 ? t.income : t.expense} />
            <View style={{ flex: 1 }}>
              <Text variant="labelMedium" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
                Savings rate
              </Text>
              <Text variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer }}>
                {d.totals.income > 0 ? `${d.totals.savingsRate}%` : '—'}
              </Text>
            </View>
          </View>
        </Card>

        {/* Cash-flow forecast */}
        {cash && (cash.historyDays > 0 || cash.events.length > 0) ? <ForecastCard cf={cash} /> : null}

        {/* Month in review */}
        {review ? (
          <TouchableRipple onPress={() => router.push('/insights')} style={{ borderRadius: 20 }} accessibilityLabel={`${review.label} in review`}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: theme.colors.primary }}>
              <View style={[styles.insightIcon, { backgroundColor: theme.colors.primaryContainer }]}>
                <Icon name="calendar-check-outline" color={theme.colors.primary} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="titleSmall" style={{ fontWeight: '700' }}>
                  Your {review.label} review is ready
                </Text>
                <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
                  {review.savingsRate !== null ? `Kept ${review.savingsRate}% of income. ` : ''}
                  {review.actions.length ? `${review.actions.length === 1 ? 'One thing' : `${review.actions.length} things`} to do this month.` : 'See how the month went.'}
                </Text>
              </View>
              <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
            </Card>
          </TouchableRipple>
        ) : null}

        {/* Insights */}
        {d.insights.length ? (
          <>
            <SectionTitle
              title="Insights for you"
              action={
                offset === 0 ? (
                  <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/insights')}>
                    {d.insights.length > 3 ? `All ${d.insights.length}` : 'More'}
                  </Text>
                ) : null
              }
            />
            {insights.map((i) => (
              <InsightCard key={i.id} insight={i} period={d.period} />
            ))}
          </>
        ) : null}

        {/* Categories */}
        <SectionTitle title="Where the money went" />
        <Card>
          {topCats.length === 0 ? (
            <EmptyState icon="chart-donut" title="No spending yet" body="Tap + to record your first expense." />
          ) : (
            <View style={{ gap: 12 }}>
              <View style={{ alignItems: 'center' }}>
                <Donut slices={d.categories.map((c) => ({ value: c.total, color: c.color, label: c.name }))} total={d.totals.expense} />
              </View>
              {topCats.map((c) => {
                const pct = d.totals.expense ? Math.round((c.total / d.totals.expense) * 100) : 0;
                return (
                  <TouchableRipple
                    key={c.categoryId ?? 'none'}
                    onPress={() =>
                      router.push({ pathname: '/transactions', params: { categoryId: c.categoryId ?? 'none', from: d.period.start, to: d.period.end } })
                    }
                    style={{ borderRadius: 12 }}
                  >
                    <View style={[styles.row, { gap: 12, paddingVertical: 4 }]}>
                      <CategoryAvatar icon={c.icon} color={c.color} size={36} />
                      <View style={{ flex: 1, gap: 4 }}>
                        <View style={[styles.row, { justifyContent: 'space-between' }]}>
                          <Text variant="bodyMedium" style={{ fontWeight: '600', flex: 1 }} numberOfLines={1}>
                            {c.name}
                          </Text>
                          <Money value={c.total} variant="bodyMedium" style={{ fontWeight: '600' }} />
                        </View>
                        <View style={[styles.row, { gap: 8 }]}>
                          <View style={{ flex: 1 }}>
                            <ProgressBar value={pct} color={c.color} />
                          </View>
                          <Text variant="labelSmall" style={[muted(theme), { width: 64, textAlign: 'right' }]}>
                            {pct}% · {c.count}×
                          </Text>
                        </View>
                      </View>
                    </View>
                  </TouchableRipple>
                );
              })}
            </View>
          )}
        </Card>

        {/* Trend */}
        <SectionTitle title="Last 6 months" />
        <Card>
          <TrendBars data={d.trend} width={contentWidth - 32} />
        </Card>

        {/* Upcoming */}
        {d.upcoming.length ? (
          <>
            <SectionTitle
              title="Coming up"
              action={
                <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/recurring')}>
                  Manage
                </Text>
              }
            />
            <Card padded={false}>
              {d.upcoming.slice(0, 5).map((u, idx) => (
                <View
                  key={`${u.rule.id}-${u.date}`}
                  style={[styles.listRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
                >
                  <Icon name={u.overdue ? 'alert-circle-outline' : 'calendar'} color={u.overdue ? t.expense : theme.colors.onSurfaceVariant} />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                      {u.rule.name}
                    </Text>
                    <Text variant="bodySmall" style={muted(theme)}>
                      {u.overdue ? 'Overdue since ' : ''}
                      {formatDate(u.date, false)}
                      {u.rule.autoPost ? ' · auto' : ''}
                    </Text>
                  </View>
                  <Money value={u.rule.amount} kind={u.rule.kind === 'income' ? 'income' : undefined} variant="bodyMedium" />
                </View>
              ))}
            </Card>
          </>
        ) : null}

        {/* Financial health */}
        {offset === 0 && health.score !== null ? (
          <TouchableRipple onPress={() => router.push('/health')} style={{ borderRadius: 20 }} accessibilityLabel="Financial health score">
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <ScoreRing score={health.score} color={healthColor(health.band)} size={64} stroke={7} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="labelLarge" style={muted(theme)}>
                  Financial health
                </Text>
                <Text variant="titleMedium" style={{ fontWeight: '700', color: healthColor(health.band) }}>
                  {BAND_LABEL[health.band!]}
                </Text>
                {health.focus ? (
                  <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
                    {maskAmounts(health.areas.find((a) => a.key === health.focus)!.action, hidden)}
                  </Text>
                ) : null}
              </View>
              <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
            </Card>
          </TouchableRipple>
        ) : null}

        {/* Tax season (December to March) */}
        {tax ? <TaxCard nudge={tax} /> : null}

        {/* Goals */}
        {goals.length ? (
          <>
            <SectionTitle
              title="Goals"
              action={
                <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/goals')}>
                  {surplus.unassigned > 0 && offset === 0 ? 'Assign savings' : 'All goals'}
                </Text>
              }
            />
            <Card>
              <View style={{ gap: 4 }}>
                {goals.slice(0, 3).map((v) => (
                  <GoalRow key={v.goal.id} view={v} compact />
                ))}
              </View>
            </Card>
          </>
        ) : null}

        {/* Members */}
        {members.length > 1 && d.totals.expense > 0 ? (
          <>
            <SectionTitle title="Who spent" />
            <Card>
              <View style={{ gap: 10 }}>
                {d.members
                  .slice()
                  .sort((a, b) => b.total - a.total)
                  .map((m) => {
                    const mem = memberName(m.memberId);
                    const pct = Math.round((m.total / d.totals.expense) * 100);
                    return (
                      <View key={m.memberId ?? 'none'} style={{ gap: 4 }}>
                        <View style={[styles.row, { justifyContent: 'space-between' }]}>
                          <Text variant="bodyMedium">{mem ? `${mem.emoji} ${mem.name}` : 'Not set'}</Text>
                          <Money value={m.total} variant="bodyMedium" />
                        </View>
                        <ProgressBar value={pct} color={mem?.color ?? theme.colors.outline} />
                      </View>
                    );
                  })}
              </View>
            </Card>
          </>
        ) : null}

        {/* Accounts */}
        <SectionTitle
          title="Accounts"
          action={
            <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/accounts')}>
              Manage
            </Text>
          }
        />
        <Card padded={false}>
          {d.balances.map((b, idx) => (
            <Pressable
              key={b.account.id}
              onPress={() => router.push({ pathname: '/transactions', params: { accountId: b.account.id } })}
              style={[styles.listRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
            >
              <CategoryAvatar icon={accountIcon(b.account.type)} color={theme.colors.primary} size={36} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                  {b.account.name}
                  {b.account.isPrivate ? '  🔒' : ''}
                </Text>
                <Text variant="bodySmall" style={muted(theme)}>
                  {b.account.type === 'credit_card' ? (b.balance < 0 ? 'Amount due' : 'No dues') : b.account.type.replace('_', ' ')}
                </Text>
              </View>
              <Money value={b.value} kind={b.value < 0 ? 'expense' : undefined} variant="bodyMedium" style={{ fontWeight: '600' }} />
            </Pressable>
          ))}
          <Pressable
            onPress={() => router.push('/networth')}
            style={[styles.listRow, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
          >
            <Text variant="bodyMedium" style={{ flex: 1, fontWeight: '700' }}>
              Net worth
            </Text>
            <Money value={d.netWorth} variant="titleMedium" style={{ fontWeight: '800' }} />
            <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
          </Pressable>
        </Card>

        <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center', marginTop: 8 }]}>
          Insights are general guidance, not professional financial advice.
        </Text>
      </ScrollView>
      <FAB icon="plus" label="Add" style={styles.fab} onPress={() => router.push('/add')} />
    </SafeAreaView>
  );
}

function ForecastCard({ cf }: { cf: CashFlow }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const f = cf.forecast;
  const last = formatDate(cf.lastDay, false);
  const color = f.status === 'short' ? t.expense : f.status === 'tight' ? t.warning : theme.colors.primary;
  const subtitle =
    f.status === 'short'
      ? `May run short around ${formatDate(f.lowest.date, false)}`
      : f.safeToday !== null
        ? `Expected on ${last}: ${hidden ? '₹ ••••' : formatINR(f.endBalance, { compact: true })}`
        : 'Set what to keep at month end';
  return (
    <TouchableRipple onPress={() => router.push('/forecast')} style={{ borderRadius: 20 }} accessibilityLabel="Cash-flow forecast">
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderColor: f.status === 'ok' ? theme.colors.outlineVariant : color }}>
        <View style={[styles.insightIcon, { backgroundColor: `${color}1F` }]}>
          <Icon name={f.status === 'short' ? 'alert-circle-outline' : 'wallet-outline'} color={color} size={22} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="labelLarge" style={muted(theme)}>
            {f.safeToday !== null ? 'Safe to spend today' : `Expected on ${last}`}
          </Text>
          <Money value={f.safeToday ?? f.endBalance} variant="titleLarge" style={{ fontWeight: '800' }} />
          <Text variant="bodySmall" style={[muted(theme), f.status !== 'ok' && { color }]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
      </Card>
    </TouchableRipple>
  );
}

function TaxCard({ nudge: n }: { nudge: TaxNudge }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p));
  const left = n.daysLeft > 0 ? ` · ${n.daysLeft} days left` : '';
  const [title, body] =
    n.kind === 'invest'
      ? [`Invest ${inr(n.amount)} more by 31 March`, `Saves ${n.name} ${inr(n.saves)} in tax under the old regime${left}`]
      : n.kind === 'switch'
        ? [`The other regime saves ${n.name} ${inr(n.saves)}`, `Tell your employer, or choose it when you file${left}`]
        : ['Old or new tax regime?', `See which costs less, and what’s worth investing before 31 March${left}`];
  const color = n.kind === 'setup' ? theme.colors.primary : t.income;
  return (
    <TouchableRipple
      onPress={() => router.push(n.kind === 'setup' ? '/tax' : { pathname: '/tax/member', params: { id: n.memberId } })}
      style={{ borderRadius: 20 }}
      accessibilityLabel="Tax helper"
    >
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={[styles.insightIcon, { backgroundColor: `${color}1F` }]}>
          <Icon name="file-percent-outline" color={color} size={22} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="labelLarge" style={muted(theme)}>
            Tax
          </Text>
          <Text variant="titleSmall" style={{ fontWeight: '700' }}>
            {title}
          </Text>
          <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
            {body}
          </Text>
        </View>
        <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
      </Card>
    </TouchableRipple>
  );
}

function HeroStat({ label, value, color }: { label: string; value: number; color: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelMedium" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
        {label}
      </Text>
      <Money value={value} compact variant="titleMedium" style={{ fontWeight: '700', color: theme.dark ? color : theme.colors.onPrimaryContainer }} />
    </View>
  );
}

/** How many days into a month Home shows last month's review. */
const REVIEW_CARD_DAYS = 10;

const styles = StyleSheet.create({
  smsCard: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  screen: { padding: 16, gap: 12, paddingBottom: 120 },
  header: { flexDirection: 'row', alignItems: 'center' },
  periodRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: -8, marginHorizontal: -8 },
  heroStats: { flexDirection: 'row', marginTop: 16, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  insightIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  fab: { position: 'absolute', right: 16, bottom: 16 },
});
