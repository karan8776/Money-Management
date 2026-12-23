import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { addMonths, daysBetween, formatDate, parseDateInput, today } from '@/domain/dates';
import { amortize, simulatePrepayment, type PrepayMode } from '@/domain/loans';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import {
  debtViews,
  findDuplicateLoanPayment,
  lastLoanPayment,
  loanPayments,
  paidThisFinancialYear,
  recordLoanPayment,
  setOutstanding,
  splitLoanPayment,
  splitsPayments,
} from '@/repos/debts';
import { DEVICE, listAccounts } from '@/repos/setup';
import { addTransaction, deleteTransaction } from '@/repos/transactions';
import { loanKindInfo } from '@/seed/defaults';
import { Field, Legend, Note, parseAmount } from '@/ui/calc-kit';
import { NetWorthLine, StackedBar, thin } from '@/ui/charts';
import { haptic } from '@/ui/haptics';
import { CategoryAvatar, EmptyState, Money, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatMonths, monthYear } from '@/ui/format';
import {
  Button,
  Callout,
  Chip,
  Choices,
  HeroCard,
  Hint,
  IconButton,
  Field as Input,
  ListGroup,
  ListRow,
  Overline,
  Section,
  SegmentedControl,
  StatGroup,
  StatTile,
} from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { alpha, dark, layout, radius, space, type } from '@/ui/tokens';

export default function LoanDetail() {
  const store = useStore();
  const p = useTokens();
  const hidden = useHideAmounts();
  const { id } = useLocalSearchParams<{ id: string }>();
  const todayISO = today();
  const d = useQuery((s) => debtViews(s, todayISO).find((v) => v.account.id === id), [id, todayISO]);
  const payments = useQuery((s) => loanPayments(s, id), [id]);
  const fy = useQuery((s) => paidThisFinancialYear(s, id, todayISO), [id, todayISO]);
  const lastPaid = useQuery((s) => lastLoanPayment(s, id), [id]);
  const payFrom = useQuery((s) => listAccounts(s).filter((a) => a.tracked && ['bank', 'cash', 'wallet'].includes(a.type)));

  const [fromId, setFromId] = useState<string | null>(() => {
    const last = store.getDevice(DEVICE.lastAccountId);
    return payFrom.find((a) => a.id === last)?.id ?? payFrom[0]?.id ?? null;
  });
  const [amount, setAmount] = useState(() => (d?.account.emi ? paiseToInput(d.account.emi) : ''));
  const [date, setDate] = useState(todayISO);
  const [payMsg, setPayMsg] = useState<{ error: boolean; text: string } | null>(null);
  /** The payment (`from|date|amount`) the person chose to record although it looks like a duplicate. */
  const [dupOk, setDupOk] = useState<string | null>(null);
  /** The payment row armed for deletion: a second tap deletes it. */
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [lump, setLump] = useState('1,00,000');
  const [extra, setExtra] = useState('0');
  const [mode, setMode] = useState<PrepayMode>('tenure');
  const [outstanding, setOutstandingText] = useState('');
  const [outMsg, setOutMsg] = useState<{ error: boolean; text: string } | null>(null);

  const schedule = useMemo(() => (d && !d.needsDetails && !d.neverRepaid ? amortize(d.owed, d.ratePct!, d.payment!) : null), [d]);
  const lumpP = parseAmount(lump || '0') ?? 0;
  const extraP = parseAmount(extra || '0') ?? 0;
  const prepay = useMemo(
    () =>
      d && !d.needsDetails && !d.neverRepaid && (lumpP > 0 || extraP > 0)
        ? simulatePrepayment({
            balance: d.owed,
            ratePct: d.ratePct!,
            emi: d.payment!,
            lumpSum: lumpP,
            extraMonthly: mode === 'tenure' ? extraP : 0,
            mode,
          })
        : null,
    [d, lumpP, extraP, mode],
  );

  if (!d) return <EmptyState icon="bank-outline" title="Loan not found" />;
  const a = d.account;
  const card = a.type === 'credit_card';
  const kind = loanKindInfo(a.loanKind);
  const split = splitsPayments(a);
  // Whole rupees: interest totals with paise read as false precision.
  const inr = (n: number) => (hidden ? '₹ ••••' : formatINR(Math.round(n / 100) * 100));
  const inrC = (n: number) => (hidden ? '₹ ••••' : formatINR(n, { compact: true }));

  const payPaise = parseRupeesToPaise(amount);
  const payDate = parseDateInput(date);
  const preview = split && payPaise && payDate ? splitLoanPayment(store, a, payPaise, payDate) : null;
  const payKey = payPaise && payDate && fromId ? `${fromId}|${payDate}|${payPaise}` : null;
  const stale = !card && !!a.emi && d.owed > 0 && (!lastPaid || daysBetween(lastPaid, todayISO) > 40);

  function pay() {
    if (!payPaise) return setPayMsg({ error: true, text: 'Enter the amount paid.' });
    if (!payDate) return setPayMsg({ error: true, text: 'Enter the date as YYYY-MM-DD.' });
    if (!fromId) return setPayMsg({ error: true, text: 'Pick the account you paid from.' });
    const dup = dupOk === payKey ? null : findDuplicateLoanPayment(store, a, payDate, payPaise);
    if (dup) {
      setDupOk(payKey);
      haptic.warning();
      return setPayMsg({
        error: true,
        text: `Looks like a duplicate: ${inr(dup.principal + dup.interest)} is already recorded on ${formatDate(dup.date)}. Tap “Record anyway” if this is a separate payment, or delete the old one under Payments.`,
      });
    }
    try {
      if (split) {
        const r = recordLoanPayment(store, {
          loanId: a.id,
          fromAccountId: fromId,
          date: payDate,
          amount: payPaise,
          memberId: store.getDevice(DEVICE.meMemberId),
        });
        setPayMsg({ error: false, text: `Recorded: ${inr(r.principal)} off the loan, ${inr(r.interest)} interest.` });
      } else {
        addTransaction(store, {
          date: payDate,
          amount: payPaise,
          kind: 'transfer',
          accountId: fromId,
          toAccountId: a.id,
          memberId: store.getDevice(DEVICE.meMemberId),
          merchant: a.name,
          note: card ? 'Card payment' : 'Loan payment',
        });
        setPayMsg({ error: false, text: `Recorded ${inr(payPaise)}.` });
      }
      setDupOk(null);
    } catch (e) {
      setPayMsg({ error: true, text: e instanceof Error ? e.message : String(e) });
    }
  }

  function updateOutstanding() {
    const owed = parseRupeesToPaise(outstanding);
    if (owed === null) return setOutMsg({ error: true, text: 'Enter what you owe today.' });
    try {
      setOutstanding(store, a.id, owed, todayISO);
      setOutstandingText('');
      setOutMsg({ error: false, text: 'Updated.' });
    } catch (e) {
      setOutMsg({ error: true, text: e instanceof Error ? e.message : String(e) });
    }
  }

  const chart =
    schedule && schedule.schedule.length > 12 && !hidden
      ? thin([
          { label: 'Today', value: d.owed },
          ...schedule.schedule
            .filter((r) => r.month % 12 === 0 || r.month === schedule.schedule.length)
            .map((r) => ({ label: monthYear(addMonths(todayISO, r.month)), value: r.balance })),
        ])
      : null;

  const principalColor = p.mode === 'dark' ? p.chartTransfer : p.link;
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: a.name,
          headerRight: () => (
            <IconButton
              icon="pencil-outline"
              accessibilityLabel="Edit loan"
              onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })}
            />
          ),
        }}
      />
      <HeroCard>
        <View style={{ gap: space.lg }}>
          <View style={[styles.row, { gap: space.md }]}>
            <CategoryAvatar icon={card ? 'credit-card-outline' : kind.icon} color={card ? dark.transfer : dark.lime} size={48} />
            <View style={{ flex: 1 }}>
              <Overline color={dark.inkMuted}>{`${card ? 'Credit card' : kind.label} · owed now`}</Overline>
              <Money value={d.owed} hero style={{ color: dark.ink, fontSize: 36 }} />
            </View>
          </View>
          {d.paidPct !== null ? (
            <View style={{ gap: space.xs }}>
              <ProgressBar value={d.paidPct} color={dark.positive} />
              <Text style={[type.bodySm, { color: dark.inkMuted }]}>{`${d.paidPct}% of the ${inrC(a.loanAmount!)} borrowed is repaid`}</Text>
            </View>
          ) : null}
          <StatGroup>
            <StatTile label="Rate" value={d.ratePct !== null ? `${d.ratePct}%` : '—'} compact />
            <StatTile label={card ? (d.paymentAssumed ? 'Min. payment' : 'You pay') : 'EMI'} value={d.payment ? inrC(d.payment) : '—'} compact />
            <StatTile
              label="Paid off"
              value={d.payoffDate ? monthYear(d.payoffDate) : '—'}
              caption={d.months !== null ? formatMonths(d.months) : undefined}
              compact
            />
          </StatGroup>
        </View>
      </HeroCard>

      {d.owed === 0 ? (
        <Callout
          tone="success"
          icon="party-popper"
          title={card ? 'Nothing owed' : 'Fully repaid'}
          body={card ? 'Nothing owed on this card.' : 'Collect the closure letter and original documents, then archive it from Edit.'}
        />
      ) : d.needsDetails ? (
        <Callout
          icon="information-outline"
          title="Add the rate and EMI"
          body="Then see the payoff date, the interest still to pay and what prepaying saves."
          actions={
            <Button mode="tonal" icon="pencil-outline" onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })}>
              Add details
            </Button>
          }
        />
      ) : d.neverRepaid ? (
        <Callout
          tone="danger"
          icon="alert-outline"
          title="What you owe keeps growing"
          body={`${inr(d.payment!)} a month doesn’t cover the interest of about ${inr(Math.round((d.owed * d.ratePct!) / 1200))}. Pay more each month.`}
        />
      ) : schedule ? (
        <Section title="Still to pay">
          <Text style={[type.body, { color: p.ink }]}>
            {`${inr(schedule.totalPaid)} over ${formatMonths(schedule.months!)}: ${inr(d.owed)} principal and ${inr(schedule.totalInterest)} interest.`}
          </Text>
          <StackedBar
            parts={[
              { value: d.owed, color: principalColor },
              { value: schedule.totalInterest, color: p.chartExpense },
            ]}
          />
          <View style={[styles.row, { gap: space.lg }]}>
            <Legend color={principalColor} label="Principal" />
            <Legend color={p.chartExpense} label="Interest" />
          </View>
          {chart ? <NetWorthLine data={chart} /> : null}
        </Section>
      ) : null}

      {stale ? (
        <Callout
          tone="warning"
          icon="calendar-alert"
          title={lastPaid ? `No EMI recorded since ${formatDate(lastPaid)}` : 'No EMI recorded yet'}
          body="Record each EMI below, or set it up once as a recurring payment into this loan: the app then splits every EMI into interest and principal on its own."
          actions={
            <Button mode="tonal" icon="calendar-sync-outline" onPress={() => router.push({ pathname: '/recurring/edit', params: { loanId: a.id } })}>
              Set up recurring EMI
            </Button>
          }
        />
      ) : null}

      {d.owed > 0 ? (
        <Section title={card ? 'Record a payment' : 'Record an EMI'}>
          <Choices label="Paid from">
            {payFrom.map((acc) => (
              <Chip key={acc.id} icon="bank-outline" selected={fromId === acc.id} onPress={() => setFromId(acc.id)}>
                {acc.name}
              </Chip>
            ))}
          </Choices>
          <View style={[styles.row, { gap: space.sm }]}>
            <Input label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} style={{ flex: 1 }} />
            <Input label="Date" placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} style={{ flex: 1 }} />
          </View>
          {preview ? (
            <Text style={[type.bodySm, { color: p.inkMuted }]}>
              {`${inr(preview.interest)} interest (an “EMI & loans” expense) + ${inr(preview.principal)} off what you owe.`}
            </Text>
          ) : null}
          <Hint error={payMsg?.error}>{payMsg?.text}</Hint>
          <Button mode="contained" icon="check" onPress={pay} style={styles.stretch}>
            {payKey && dupOk === payKey ? 'Record anyway' : 'Record payment'}
          </Button>
        </Section>
      ) : null}

      {!d.needsDetails && !d.neverRepaid && d.owed > 0 ? (
        <Section title="Prepayment simulator">
          <Field
            label="Pay off now (lump sum)"
            prefix="₹"
            value={lump}
            onChange={setLump}
            chips={['0', '50,000', '1,00,000', '5,00,000'].map((v) => ({ label: v === '0' ? 'None' : `₹${v}`, value: v }))}
          />
          <SegmentedControl
            value={mode}
            onValueChange={setMode}
            buttons={[
              { value: 'tenure', label: 'Finish sooner', icon: 'calendar-clock' },
              { value: 'emi', label: 'Lower EMI', icon: 'arrow-down' },
            ]}
          />
          {mode === 'tenure' ? (
            <Field
              label="Extra every month"
              prefix="₹"
              value={extra}
              onChange={setExtra}
              chips={['0', '2,000', '5,000', '10,000'].map((v) => ({ label: v === '0' ? 'None' : `+₹${v}`, value: v }))}
            />
          ) : null}
          {prepay ? (
            <View style={[styles.result, { backgroundColor: alpha(p.positive, p.mode === 'dark' ? 0.12 : 0.1) }]}>
              <Text style={[type.overline, { color: p.positive }]}>INTEREST SAVED</Text>
              <Text style={[type.display, { color: p.positive }]}>{inr(prepay.interestSaved)}</Text>
              <Text style={[type.body, { color: p.ink }]}>
                {prepay.after.months === 0
                  ? 'That clears the loan today.'
                  : mode === 'tenure'
                    ? `Paid off by ${monthYear(addMonths(todayISO, prepay.after.months!))}, ${formatMonths(prepay.monthsSaved)} sooner${extraP > 0 ? `, paying ${inr(prepay.after.emi)} a month` : ''}.`
                    : `EMI drops to ${inr(prepay.after.emi)} (${inr(d.payment! - prepay.after.emi)} less), same end date.`}
              </Text>
              {lumpP > 0 && prepay.interestSaved > 0 ? (
                <Text style={[type.bodySm, { color: p.inkMuted }]}>
                  {`Every ₹1 prepaid saves ₹${(prepay.interestSaved / lumpP).toFixed(2)} of interest${mode === 'tenure' && extraP > 0 ? ' (with the extra EMI)' : ''}.`}
                </Text>
              ) : null}
            </View>
          ) : (
            <Note>Enter a lump sum or an extra monthly amount.</Note>
          )}
          <Note>
            Cutting the tenure saves more interest; lowering the EMI frees up monthly cash. Before prepaying, keep your emergency fund intact
            {a.loanKind === 'home' ? ', and compare with investing: a home loan at 8–9% also gives tax benefits' : ''}.
          </Note>
        </Section>
      ) : null}

      {!card && (fy.interest > 0 || fy.principal > 0) ? (
        <Section title={`This financial year (from ${formatDate(fy.from)})`}>
          <StatGroup>
            <StatTile label="Principal repaid" value={inrC(fy.principal)} compact />
            <StatTile label="Interest paid" value={inrC(fy.interest)} compact />
          </StatGroup>
          {kind.tax ? <Note icon="file-document-outline">{kind.tax}</Note> : null}
        </Section>
      ) : null}

      {payments.length ? (
        <View style={{ gap: space.sm }}>
          <ListGroup title="Payments">
            {payments.map((x) =>
              deleteId === x.id ? (
                <ListRow
                  key={x.id}
                  icon="delete-outline"
                  danger
                  title="Tap again to delete"
                  description={`${formatDate(x.date)} · ${x.interest ? 'principal and interest' : 'this payment'} will be removed`}
                  right={<Money value={x.principal + x.interest} style={[type.amount, { color: p.danger }]} />}
                  onPress={() => {
                    deleteTransaction(store, x.id);
                    haptic.warning();
                    setDeleteId(null);
                    setDupOk(null);
                  }}
                />
              ) : (
                <ListRow
                  key={x.id}
                  icon="cash-check"
                  title={formatDate(x.date)}
                  description={x.interest ? `${inr(x.principal)} principal · ${inr(x.interest)} interest` : undefined}
                  right={<Money value={x.principal + x.interest} style={[type.amount, { color: p.ink }]} />}
                  onPress={() => setDeleteId(x.id)}
                  accessibilityLabel={`Payment on ${formatDate(x.date)}. Tap to delete.`}
                />
              ),
            )}
          </ListGroup>
          <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>Entered a payment twice? Tap it, then tap again to delete it.</Text>
        </View>
      ) : null}

      <Section
        title="Match the lender’s statement"
        footnote="If the outstanding in your bank’s app differs (rate changes, charges, payments not recorded here), enter it to correct what you owe."
      >
        <View style={[styles.row, { gap: space.sm }]}>
          <Input label="Owed today (₹)" keyboardType="decimal-pad" value={outstanding} onChangeText={setOutstandingText} style={{ flex: 1 }} />
          <Button mode="tonal" onPress={updateOutstanding}>
            Update
          </Button>
        </View>
        <Hint error={outMsg?.error}>{outMsg?.text}</Hint>
      </Section>
      {a.isPrivate ? <Note icon="lock-outline">Private to this phone: not sent to your partner.</Note> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignSelf: 'stretch' },
  result: { borderRadius: radius.md, padding: space.lg, gap: space.xs },
});
