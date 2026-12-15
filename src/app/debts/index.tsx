import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { addMonths, today } from '@/domain/dates';
import { payoff, type PayoffResult, type Strategy } from '@/domain/loans';
import { formatINR } from '@/domain/money';
import { debtSummary, type DebtView } from '@/repos/debts';
import { loanKindInfo } from '@/seed/defaults';
import { Field, Note, parseAmount } from '@/ui/calc-kit';
import { NetWorthLine, thin } from '@/ui/charts';
import { CategoryAvatar, EmptyState, Icon, Money, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { formatMonths, monthYear } from '@/ui/format';
import { Button, Callout, HeroCard, ListGroup, ListRow, Overline, Pressable, Section, SegmentedControl, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { alpha, dark, layout, radius, space, type } from '@/ui/tokens';

const EXTRA_CHIPS = ['0', '2,000', '5,000', '10,000', '25,000'].map((v) => ({ label: v === '0' ? 'None' : `+₹${v}`, value: v }));

export default function DebtPlanner() {
  const p = useTokens();
  const hidden = useHideAmounts();
  const todayISO = today();
  const sum = useQuery((s) => debtSummary(s, todayISO), [todayISO]);
  const [extra, setExtra] = useState('5,000');
  const [strategy, setStrategy] = useState<Exclude<Strategy, 'minimum'>>('avalanche');
  const inr = (n: number) => (hidden ? '₹ ••••' : formatINR(n, { compact: true }));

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
      <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
        <Stack.Screen options={{ title: 'Debt planner' }} />
        <Section>
          <EmptyState
            icon="party-popper"
            title={sum.cardDues ? 'No loans to plan' : 'No debt. Well done!'}
            body={
              sum.cardDues
                ? `Your cards have ${inr(sum.cardDues)} due. Paid in full by the due date, they cost no interest. If you carry a balance, add the card’s interest rate in Accounts to plan it here.`
                : 'Add a home, car, personal or education loan to see its payoff date, the interest left and what prepaying saves.'
            }
            action={
              <View style={{ gap: space.sm, alignSelf: 'stretch' }}>
                <Button
                  mode="contained"
                  icon="plus"
                  style={styles.stretch}
                  onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'loan' } })}
                >
                  Add a loan
                </Button>
                <Button
                  icon="calculator-variant-outline"
                  style={styles.stretch}
                  onPress={() => router.push({ pathname: '/calculators/[kind]', params: { kind: 'emi' } })}
                >
                  EMI calculator
                </Button>
              </View>
            }
          />
        </Section>
      </ScrollView>
    );
  }

  const dti = sum.emiToIncomePct;
  const dtiTone = dti === null ? 'info' : dti <= 30 ? 'success' : dti <= 45 ? 'warning' : 'danger';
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
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Debt planner' }} />
      <HeroCard>
        <Overline color={dark.inkMuted}>You owe</Overline>
        <Money value={sum.owed} hero style={{ color: dark.ink, fontSize: 40 }} />
        <StatGroup style={{ marginTop: space.md }}>
          <StatTile label="EMIs / mo" value={inr(sum.monthlyEmi)} compact />
          <StatTile label="Interest" value={sum.debtFreeMonths !== null ? inr(sum.interestLeft) : '—'} compact />
          <StatTile label="Debt-free" value={sum.debtFreeMonths !== null ? monthYear(addMonths(todayISO, sum.debtFreeMonths)) : '—'} compact />
        </StatGroup>
        {sum.debtFreeMonths === null && sum.plannable.length < debts.length ? (
          <Text style={[type.bodySm, { color: dark.inkMuted, marginTop: space.md }]}>
            Add the interest rate and EMI to every loan to see when you’ll be debt-free.
          </Text>
        ) : null}
      </HeroCard>

      {dtiText && sum.monthlyEmi > 0 ? (
        <Callout tone={dtiTone} icon="scale-balance" title={`EMIs take ${dti}% of your income`} body={dtiText} />
      ) : null}

      <View style={{ gap: space.md }}>
        <ListGroup title="Your loans & cards">
          {debts
            .slice()
            .sort((a, b) => (b.ratePct ?? -1) - (a.ratePct ?? -1))
            .map((d) => (
              <DebtRow key={d.account.id} d={d} />
            ))}
          <ListRow icon="plus" title="Add a loan" onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'loan' } })} />
        </ListGroup>
        {sum.cardDues > 0 ? (
          <Note icon="credit-card-outline">
            {`Plus ${inr(sum.cardDues)} on cards you pay in full each month (no interest). If you carry a card balance, add its interest rate in Accounts to include it.`}
          </Note>
        ) : null}
      </View>

      {plans && chosen ? (
        <>
          <Section title="Pay off faster">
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
                <View style={[styles.row, { gap: space.sm, alignItems: 'stretch' }]}>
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
                <Note>
                  Avalanche puts the extra into the highest interest rate first: the least interest overall. Snowball clears the smallest balance
                  first: quick wins that keep you going. Either way, when a debt is cleared its payment moves to the next one. “Saves” compares with
                  paying each debt only its own EMI.
                </Note>
              </>
            )}
          </Section>

          {!single ? (
            <View style={{ gap: space.md }}>
              <SegmentedControl
                value={strategy}
                onValueChange={setStrategy}
                buttons={[
                  { value: 'avalanche', label: 'Avalanche order', icon: 'percent-outline' },
                  { value: 'snowball', label: 'Snowball order', icon: 'snowflake' },
                ]}
              />
              <ListGroup>
                {chosen.order.map((o, i) => (
                  <ListRow
                    key={o.id}
                    left={
                      <View style={[styles.step, { backgroundColor: p.lime }]}>
                        <Text style={[type.label, { color: p.onLime }]}>{i + 1}</Text>
                      </View>
                    }
                    title={o.name}
                    value={`cleared ${monthYear(addMonths(todayISO, o.month))}`}
                  />
                ))}
              </ListGroup>
            </View>
          ) : null}

          {chosen.months !== null && chosen.balances.length > 2 && !hidden ? (
            <Section title="What you owe over time">
              <NetWorthLine data={yearly(chosen, todayISO)} />
            </Section>
          ) : null}
        </>
      ) : null}

      <Note>
        Estimates assume today’s rates stay the same. Banks can’t charge a prepayment or foreclosure fee on floating-rate loans to individuals (RBI
        rule); fixed-rate and personal loans may have one, so check before prepaying.
      </Note>
    </ScrollView>
  );
}

/** Year-end points of a payoff (and the final month), for the line chart. */
function yearly(plan: PayoffResult, todayISO: string): { label: string; value: number }[] {
  const pts: { label: string; value: number }[] = [];
  for (let m = 0; m < plan.balances.length; m += 12)
    pts.push({ label: m === 0 ? 'Today' : monthYear(addMonths(todayISO, m)), value: plan.balances[m] });
  const last = plan.balances.length - 1;
  if (last % 12 !== 0) pts.push({ label: monthYear(addMonths(todayISO, last)), value: plan.balances[last] });
  return thin(pts);
}

function DebtRow({ d }: { d: DebtView }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const card = d.account.type === 'credit_card';
  const icon = card ? 'credit-card-outline' : loanKindInfo(d.account.loanKind).icon;
  const inr = (n: number) => (hidden ? '₹ ••••' : formatINR(n, { compact: true }));
  const detail = d.needsDetails
    ? 'Add the interest rate and EMI'
    : d.neverRepaid
      ? `${d.ratePct}% · ${inr(d.payment!)} a month doesn’t cover the interest`
      : `${d.ratePct}% · ${card ? (d.paymentAssumed ? `min. ${inr(d.payment!)}` : inr(d.payment!)) : `EMI ${inr(d.payment!)}`} · ends ${monthYear(d.payoffDate!)}`;
  return (
    <Pressable onPress={() => router.push({ pathname: '/debts/loan', params: { id: d.account.id } })} scaleTo={0.985} style={styles.debt}>
      <View style={[styles.row, { gap: 14 }]}>
        <CategoryAvatar icon={icon} color={card ? p.transfer : p.mode === 'dark' ? p.lime : p.link} size={36} />
        <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
            {d.account.name}
            {d.account.isPrivate ? '  🔒' : ''}
          </Text>
          <Text style={[type.bodySm, { color: d.needsDetails || d.neverRepaid ? p.warning : p.inkMuted }]}>{detail}</Text>
        </View>
        <Money value={d.owed} compact style={[type.amount, { color: p.ink }]} />
      </View>
      {d.paidPct !== null ? (
        <View style={[styles.row, { gap: space.sm, paddingLeft: 50 }]}>
          <View style={{ flex: 1 }}>
            <ProgressBar value={d.paidPct} color={p.positive} height={6} />
          </View>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>{d.paidPct}% repaid</Text>
        </View>
      ) : null}
    </Pressable>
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
  inr: (n: number) => string;
}) {
  const p = useTokens();
  const title = plan.strategy === 'avalanche' ? 'Avalanche' : 'Snowball';
  const saved = base.months !== null ? base.totalInterest - plan.totalInterest : null;
  const accent = p.mode === 'dark' ? p.lime : p.ink;
  return (
    <Pressable
      onPress={onPress}
      feedback="select"
      scaleTo={0.97}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[
        styles.strategy,
        { borderColor: selected ? accent : p.hairline, borderWidth: selected ? 2 : StyleSheet.hairlineWidth },
        selected ? { backgroundColor: alpha(p.lime, p.mode === 'dark' ? 0.08 : 0.16) } : null,
      ]}
    >
      <View style={[styles.row, { gap: 6 }]}>
        <Icon name={plan.strategy === 'avalanche' ? 'percent-outline' : 'snowflake'} size={18} color={p.ink} />
        <Text style={[type.titleSm, { color: p.ink, flex: 1 }]}>{title}</Text>
      </View>
      {best ? <Text style={[type.overline, { color: p.positive }]}>LEAST INTEREST</Text> : null}
      <View style={{ gap: 2, marginTop: space.xs }}>
        <Text style={[type.overline, { color: p.inkMuted }]}>DEBT-FREE</Text>
        <Text style={[type.title, { color: p.ink }]}>{plan.months !== null ? monthYear(addMonths(todayISO, plan.months)) : 'Never'}</Text>
      </View>
      <View style={{ gap: 2 }}>
        <Text style={[type.overline, { color: p.inkMuted }]}>INTEREST</Text>
        <Text style={[type.amount, { color: p.ink }]}>{inr(plan.totalInterest)}</Text>
      </View>
      {saved !== null && saved > 0 ? (
        <Text style={[type.bodySm, { color: p.positive }]}>
          {`Saves ${inr(saved)}${plan.months !== null ? `, ${formatMonths(base.months! - plan.months)} sooner` : ''}`}
        </Text>
      ) : null}
    </Pressable>
  );
}

function SingleResult({
  plan,
  base,
  extra,
  todayISO,
  inr,
}: {
  plan: PayoffResult;
  base: PayoffResult;
  extra: number;
  todayISO: string;
  inr: (n: number) => string;
}) {
  const p = useTokens();
  if (plan.months === null)
    return <Note icon="alert-outline">The payments don’t cover the interest, so the debt keeps growing. Pay more each month.</Note>;
  const saved = base.months !== null ? base.totalInterest - plan.totalInterest : 0;
  return (
    <View style={{ gap: space.xs }}>
      <Text style={[type.title, { color: p.ink }]}>{`Debt-free by ${monthYear(addMonths(todayISO, plan.months))}`}</Text>
      {extra > 0 && base.months !== null ? (
        <Text style={[type.body, { color: p.positive }]}>
          {`${formatMonths(base.months - plan.months)} sooner and ${inr(saved)} less interest than paying only the EMI.`}
        </Text>
      ) : (
        <Text
          style={[type.body, { color: p.inkMuted }]}
        >{`Interest still to pay: ${inr(plan.totalInterest)}. Add an extra amount to see what it saves.`}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignSelf: 'stretch' },
  debt: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  step: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  strategy: { flex: 1, borderRadius: radius.md, padding: space.md, gap: space.xs },
});
