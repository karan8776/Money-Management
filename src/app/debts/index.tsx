import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, SegmentedButtons, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { addMonths, today } from '@/domain/dates';
import { payoff, type PayoffResult, type Strategy } from '@/domain/loans';
import { formatINR } from '@/domain/money';
import { debtSummary, type DebtView } from '@/repos/debts';
import { loanKindInfo } from '@/seed/defaults';
import { Field, Note, parseAmount } from '@/ui/calc-kit';
import { NetWorthLine, thin } from '@/ui/charts';
import { Card, CategoryAvatar, EmptyState, Icon, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { formatMonths, monthYear } from '@/ui/format';

const EXTRA_CHIPS = ['0', '2,000', '5,000', '10,000', '25,000'].map((v) => ({ label: v === '0' ? 'None' : `+₹${v}`, value: v }));

export default function DebtPlanner() {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const { width } = useWindowDimensions();
  const todayISO = today();
  const sum = useQuery((s) => debtSummary(s, todayISO), [todayISO]);
  const [extra, setExtra] = useState('5,000');
  const [strategy, setStrategy] = useState<Exclude<Strategy, 'minimum'>>('avalanche');
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));

  const extraPaise = parseAmount(extra || '0') ?? 0;
  const minSum = sum.plannable.reduce((s, d) => s + d.minPayment, 0);
  const plans = useMemo(() => {
    if (!sum.plannable.length) return null;
    return {
      minimum: payoff(sum.plannable, 0, 'minimum'),
      avalanche: payoff(sum.plannable, minSum + extraPaise, 'avalanche'),
      snowball: payoff(sum.plannable, minSum + extraPaise, 'snowball'),
    };
  }, [sum.plannable, minSum, extraPaise]);

  const debts = [...sum.loans, ...sum.cards];
  if (!debts.length) {
    return (
      <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
        <Stack.Screen options={{ title: 'Debt planner' }} />
        <Card>
          <EmptyState
            icon="party-popper"
            title={sum.cardDues ? 'No loans to plan' : 'No debt. Well done!'}
            body={
              sum.cardDues
                ? `Your cards have ${inr(sum.cardDues)} due. Paid in full by the due date, they cost no interest. If you carry a balance, add the card’s interest rate in Accounts to plan it here.`
                : 'Add a home, car, personal or education loan to see its payoff date, the interest left and what prepaying saves.'
            }
            action={
              <View style={{ gap: 8, alignSelf: 'stretch' }}>
                <Button mode="contained" icon="plus" onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'loan' } })}>
                  Add a loan
                </Button>
                <Button icon="calculator-variant-outline" onPress={() => router.push({ pathname: '/calculators/[kind]', params: { kind: 'emi' } })}>
                  EMI calculator
                </Button>
              </View>
            }
          />
        </Card>
      </ScrollView>
    );
  }

  const dti = sum.emiToIncomePct;
  const dtiTone = dti === null ? null : dti <= 30 ? 'income' : dti <= 45 ? 'warning' : 'expense';
  const dtiText =
    dti === null
      ? null
      : dti <= 30
        ? `EMIs take ${dti}% of your income: comfortable.`
        : dti <= 45
          ? `EMIs take ${dti}% of your income: manageable, but avoid new loans. Lenders get cautious above 40–50%.`
          : `EMIs take ${dti}% of your income: stretched. Hold off new loans and put any spare money into the costliest debt.`;

  const chosen = plans?.[strategy];
  const best = plans ? (plans.avalanche.totalInterest <= plans.snowball.totalInterest ? 'avalanche' : 'snowball') : null;
  const single = sum.plannable.length === 1;

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Debt planner' }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 10 }}>
        <View>
          <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
            You owe
          </Text>
          <Money value={sum.owed} variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
        </View>
        <View style={[styles.row, { gap: 8 }]}>
          <HeroStat label="EMIs a month" value={inr(sum.monthlyEmi)} />
          <HeroStat label="Interest left" value={sum.debtFreeMonths !== null ? inr(sum.interestLeft) : '—'} />
          <HeroStat label="Debt-free" value={sum.debtFreeMonths !== null ? monthYear(addMonths(todayISO, sum.debtFreeMonths)) : '—'} />
        </View>
        {sum.debtFreeMonths === null && sum.plannable.length < debts.length ? (
          <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
            Add the interest rate and EMI to every loan to see when you’ll be debt-free.
          </Text>
        ) : null}
      </Card>

      {dtiText && sum.monthlyEmi > 0 ? (
        <Card style={{ flexDirection: 'row', gap: 12, backgroundColor: `${t[dtiTone!]}14`, borderColor: 'transparent' }}>
          <Icon name="scale-balance" color={t[dtiTone!]} />
          <Text variant="bodyMedium" style={{ flex: 1 }}>
            {dtiText}
          </Text>
        </Card>
      ) : null}

      <SectionTitle
        title="Your loans & cards"
        action={
          <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'loan' } })}>
            Add loan
          </Text>
        }
      />
      <Card padded={false}>
        {debts
          .slice()
          .sort((a, b) => (b.ratePct ?? -1) - (a.ratePct ?? -1))
          .map((d, i) => (
            <DebtRow key={d.account.id} d={d} first={i === 0} />
          ))}
      </Card>
      {sum.cardDues > 0 ? (
        <Note icon="credit-card-outline">
          {`Plus ${inr(sum.cardDues)} on cards you pay in full each month (no interest). If you carry a card balance, add its interest rate in Accounts to include it.`}
        </Note>
      ) : null}

      {plans && chosen ? (
        <>
          <SectionTitle title="Pay off faster" />
          <Card style={{ gap: 12 }}>
            <Field
              label="Extra you can pay each month"
              prefix="₹"
              value={extra}
              onChange={setExtra}
              chips={EXTRA_CHIPS}
              hint={`On top of your EMIs and card payments of ${inr(minSum)} a month.`}
            />
            {single ? (
              <SingleResult plan={chosen} base={plans.minimum} extra={extraPaise} todayISO={todayISO} inr={inr} />
            ) : (
              <>
                <View style={[styles.row, { gap: 8, alignItems: 'stretch' }]}>
                  {(['avalanche', 'snowball'] as const).map((k) => (
                    <StrategyCard
                      key={k}
                      plan={plans[k]}
                      base={plans.minimum}
                      todayISO={todayISO}
                      selected={strategy === k}
                      best={best === k && plans.avalanche.totalInterest !== plans.snowball.totalInterest}
                      onPress={() => setStrategy(k)}
                      inr={inr}
                    />
                  ))}
                </View>
                <Text variant="bodySmall" style={muted(theme)}>
                  Avalanche puts the extra into the highest interest rate first: the least interest overall. Snowball clears the smallest balance
                  first: quick wins that keep you going. Either way, when a debt is cleared its payment moves to the next one. “Saves” compares
                  with paying each debt only its own EMI.
                </Text>
              </>
            )}
          </Card>

          {!single ? (
            <>
              <SegmentedButtons
                value={strategy}
                onValueChange={(v) => setStrategy(v as typeof strategy)}
                buttons={[
                  { value: 'avalanche', label: 'Avalanche order', icon: 'percent-outline' },
                  { value: 'snowball', label: 'Snowball order', icon: 'snowflake' },
                ]}
              />
              <Card padded={false}>
                {chosen.order.map((o, i) => (
                  <View key={o.id} style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
                    <View style={[styles.badge, { backgroundColor: theme.colors.primaryContainer }]}>
                      <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
                        {i + 1}
                      </Text>
                    </View>
                    <Text variant="bodyMedium" style={{ flex: 1, fontWeight: '600' }}>
                      {o.name}
                    </Text>
                    <Text variant="bodySmall" style={muted(theme)}>
                      cleared {monthYear(addMonths(todayISO, o.month))}
                    </Text>
                  </View>
                ))}
              </Card>
            </>
          ) : null}

          {chosen.months !== null && chosen.balances.length > 2 && !hidden ? (
            <Card>
              <Text variant="titleSmall" style={{ fontWeight: '700', marginBottom: 8 }}>
                What you owe over time
              </Text>
              <NetWorthLine data={yearly(chosen, todayISO)} width={Math.min(width, 720) - 32} />
            </Card>
          ) : null}
        </>
      ) : null}

      <Note>
        Estimates assume today’s rates stay the same. Banks can’t charge a prepayment or foreclosure fee on floating-rate loans to individuals
        (RBI rule); fixed-rate and personal loans may have one, so check before prepaying.
      </Note>
    </ScrollView>
  );
}

/** Year-end points of a payoff (and the final month), for the line chart. */
function yearly(plan: PayoffResult, todayISO: string): { label: string; value: number }[] {
  const pts: { label: string; value: number }[] = [];
  for (let m = 0; m < plan.balances.length; m += 12) pts.push({ label: m === 0 ? 'Today' : monthYear(addMonths(todayISO, m)), value: plan.balances[m] });
  const last = plan.balances.length - 1;
  if (last % 12 !== 0) pts.push({ label: monthYear(addMonths(todayISO, last)), value: plan.balances[last] });
  return thin(pts);
}

function HeroStat({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelSmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }} numberOfLines={1}>
        {label}
      </Text>
      <Text variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function DebtRow({ d, first }: { d: DebtView; first: boolean }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const card = d.account.type === 'credit_card';
  const icon = card ? 'credit-card-outline' : loanKindInfo(d.account.loanKind).icon;
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));
  const detail = d.needsDetails
    ? 'Add the interest rate and EMI'
    : d.neverRepaid
      ? `${d.ratePct}% · ${inr(d.payment!)} a month doesn’t cover the interest`
      : `${d.ratePct}% · ${card ? (d.paymentAssumed ? `min. ${inr(d.payment!)}` : inr(d.payment!)) : `EMI ${inr(d.payment!)}`} · ends ${monthYear(d.payoffDate!)}`;
  return (
    <TouchableRipple
      onPress={() => router.push({ pathname: '/debts/loan', params: { id: d.account.id } })}
      style={!first ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant } : undefined}
    >
      <View style={{ padding: 14, gap: 8 }}>
        <View style={[styles.row, { gap: 12 }]}>
          <CategoryAvatar icon={icon} color={card ? t.transfer : theme.colors.primary} size={36} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
              {d.account.name}
              {d.account.isPrivate ? '  🔒' : ''}
            </Text>
            <Text variant="bodySmall" style={{ color: d.needsDetails || d.neverRepaid ? t.warning : theme.colors.onSurfaceVariant }}>
              {detail}
            </Text>
          </View>
          <Money value={d.owed} compact variant="bodyLarge" style={{ fontWeight: '700' }} />
        </View>
        {d.paidPct !== null ? (
          <View style={[styles.row, { gap: 8 }]}>
            <View style={{ flex: 1 }}>
              <ProgressBar value={d.paidPct} color={t.income} />
            </View>
            <Text variant="labelSmall" style={muted(theme)}>
              {d.paidPct}% repaid
            </Text>
          </View>
        ) : null}
      </View>
    </TouchableRipple>
  );
}

function StrategyCard({
  plan,
  base,
  todayISO,
  selected,
  best,
  onPress,
  inr,
}: {
  plan: PayoffResult;
  base: PayoffResult;
  todayISO: string;
  selected: boolean;
  best: boolean;
  onPress: () => void;
  inr: (p: number) => string;
}) {
  const theme = useTheme();
  const t = useTone();
  const title = plan.strategy === 'avalanche' ? 'Avalanche' : 'Snowball';
  const saved = base.months !== null ? base.totalInterest - plan.totalInterest : null;
  return (
    <TouchableRipple
      onPress={onPress}
      style={[styles.strategy, { borderColor: selected ? theme.colors.primary : theme.colors.outlineVariant, borderWidth: selected ? 2 : 1 }]}
      borderless
    >
      <View style={{ gap: 4 }}>
        <View style={[styles.row, { gap: 6 }]}>
          <Icon name={plan.strategy === 'avalanche' ? 'percent-outline' : 'snowflake'} size={18} color={theme.colors.primary} />
          <Text variant="titleSmall" style={{ fontWeight: '700' }}>
            {title}
          </Text>
        </View>
        {best ? (
          <Text variant="labelSmall" style={{ color: t.income, fontWeight: '700' }}>
            LEAST INTEREST
          </Text>
        ) : null}
        <Text variant="labelSmall" style={muted(theme)}>
          Debt-free
        </Text>
        <Text variant="titleMedium" style={{ fontWeight: '700' }}>
          {plan.months !== null ? monthYear(addMonths(todayISO, plan.months)) : 'Never'}
        </Text>
        <Text variant="labelSmall" style={muted(theme)}>
          Interest
        </Text>
        <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
          {inr(plan.totalInterest)}
        </Text>
        {saved !== null && saved > 0 ? (
          <Text variant="bodySmall" style={{ color: t.income }}>
            {`Saves ${inr(saved)}${plan.months !== null ? `, ${formatMonths(base.months! - plan.months)} sooner` : ''}`}
          </Text>
        ) : null}
      </View>
    </TouchableRipple>
  );
}

function SingleResult({ plan, base, extra, todayISO, inr }: { plan: PayoffResult; base: PayoffResult; extra: number; todayISO: string; inr: (p: number) => string }) {
  const t = useTone();
  if (plan.months === null) return <Note icon="alert-outline">The payments don’t cover the interest, so the debt keeps growing. Pay more each month.</Note>;
  const saved = base.months !== null ? base.totalInterest - plan.totalInterest : 0;
  return (
    <View style={{ gap: 4 }}>
      <Text variant="titleMedium" style={{ fontWeight: '700' }}>
        {`Debt-free by ${monthYear(addMonths(todayISO, plan.months))}`}
      </Text>
      {extra > 0 && base.months !== null ? (
        <Text variant="bodyMedium" style={{ color: t.income }}>
          {`${formatMonths(base.months - plan.months)} sooner and ${inr(saved)} less interest than paying only the EMI.`}
        </Text>
      ) : (
        <Text variant="bodyMedium">{`Interest still to pay: ${inr(plan.totalInterest)}. Add an extra amount to see what it saves.`}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  badge: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  strategy: { flex: 1, borderRadius: 16, padding: 12 },
});
