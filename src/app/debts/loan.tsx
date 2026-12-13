import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, Chip, HelperText, IconButton, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import { addMonths, daysBetween, formatDate, parseDateInput, today } from '@/domain/dates';
import { amortize, simulatePrepayment, type PrepayMode } from '@/domain/loans';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import {
  debtViews,
  lastLoanPayment,
  loanPayments,
  paidThisFinancialYear,
  recordLoanPayment,
  setOutstanding,
  splitLoanPayment,
  splitsPayments,
} from '@/repos/debts';
import { DEVICE, listAccounts } from '@/repos/setup';
import { addTransaction } from '@/repos/transactions';
import { loanKindInfo } from '@/seed/defaults';
import { Field, Legend, Note, parseAmount } from '@/ui/calc-kit';
import { NetWorthLine, StackedBar, thin } from '@/ui/charts';
import { Card, CategoryAvatar, EmptyState, Icon, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatMonths, monthYear } from '@/ui/format';

export default function LoanDetail() {
  const store = useStore();
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const todayISO = today();
  const d = useQuery((s) => debtViews(s, todayISO).find((v) => v.account.id === id), [id, todayISO]);
  const payments = useQuery((s) => loanPayments(s, id), [id]);
  const fy = useQuery((s) => paidThisFinancialYear(s, id, todayISO), [id, todayISO]);
  const lastPaid = useQuery((s) => lastLoanPayment(s, id), [id]);
  const payFrom = useQuery((s) => listAccounts(s).filter((a) => ['bank', 'cash', 'wallet'].includes(a.type)));

  const [fromId, setFromId] = useState<string | null>(() => {
    const last = store.getDevice(DEVICE.lastAccountId);
    return payFrom.find((a) => a.id === last)?.id ?? payFrom[0]?.id ?? null;
  });
  const [amount, setAmount] = useState(() => (d?.account.emi ? paiseToInput(d.account.emi) : ''));
  const [date, setDate] = useState(todayISO);
  const [payMsg, setPayMsg] = useState<{ error: boolean; text: string } | null>(null);
  const [lump, setLump] = useState('1,00,000');
  const [extra, setExtra] = useState('0');
  const [mode, setMode] = useState<PrepayMode>('tenure');
  const [outstanding, setOutstandingText] = useState('');
  const [outMsg, setOutMsg] = useState<{ error: boolean; text: string } | null>(null);

  const schedule = useMemo(
    () => (d && !d.needsDetails && !d.neverRepaid ? amortize(d.owed, d.ratePct!, d.payment!) : null),
    [d],
  );
  const lumpP = parseAmount(lump || '0') ?? 0;
  const extraP = parseAmount(extra || '0') ?? 0;
  const prepay = useMemo(
    () =>
      d && !d.needsDetails && !d.neverRepaid && (lumpP > 0 || extraP > 0)
        ? simulatePrepayment({ balance: d.owed, ratePct: d.ratePct!, emi: d.payment!, lumpSum: lumpP, extraMonthly: mode === 'tenure' ? extraP : 0, mode })
        : null,
    [d, lumpP, extraP, mode],
  );

  if (!d) return <EmptyState icon="bank-outline" title="Loan not found" />;
  const a = d.account;
  const card = a.type === 'credit_card';
  const kind = loanKindInfo(a.loanKind);
  const split = splitsPayments(a);
  // Whole rupees: interest totals with paise read as false precision.
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(Math.round(p / 100) * 100));
  const inrC = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));

  const payPaise = parseRupeesToPaise(amount);
  const payDate = parseDateInput(date);
  const preview = split && payPaise && payDate ? splitLoanPayment(store, a, payPaise, payDate) : null;
  const stale = !card && !!a.emi && d.owed > 0 && (!lastPaid || daysBetween(lastPaid, todayISO) > 40);

  function pay() {
    if (!payPaise) return setPayMsg({ error: true, text: 'Enter the amount paid.' });
    if (!payDate) return setPayMsg({ error: true, text: 'Enter the date as YYYY-MM-DD.' });
    if (!fromId) return setPayMsg({ error: true, text: 'Pick the account you paid from.' });
    try {
      if (split) {
        const r = recordLoanPayment(store, { loanId: a.id, fromAccountId: fromId, date: payDate, amount: payPaise, memberId: store.getDevice(DEVICE.meMemberId) });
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
    } catch (e) {
      setPayMsg({ error: true, text: e instanceof Error ? e.message : String(e) });
    }
  }

  function updateOutstanding() {
    const p = parseRupeesToPaise(outstanding);
    if (p === null) return setOutMsg({ error: true, text: 'Enter what you owe today.' });
    try {
      setOutstanding(store, a.id, p, todayISO);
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

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: a.name,
          headerRight: () => (
            <IconButton icon="pencil-outline" accessibilityLabel="Edit loan" onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })} />
          ),
        }}
      />
      <Card style={{ gap: 10 }}>
        <View style={[styles.row, { gap: 12 }]}>
          <CategoryAvatar icon={card ? 'credit-card-outline' : kind.icon} color={card ? t.transfer : theme.colors.primary} size={48} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyMedium" style={muted(theme)}>
              {card ? 'Credit card' : kind.label} · owed now
            </Text>
            <Money value={d.owed} variant="headlineMedium" style={{ fontWeight: '800' }} />
          </View>
        </View>
        {d.paidPct !== null ? (
          <View style={{ gap: 4 }}>
            <ProgressBar value={d.paidPct} color={t.income} />
            <Text variant="bodySmall" style={muted(theme)}>
              {`${d.paidPct}% of the ${inrC(a.loanAmount!)} borrowed is repaid`}
            </Text>
          </View>
        ) : null}
        <View style={[styles.row, { gap: 8 }]}>
          <Stat label="Interest" value={d.ratePct !== null ? `${d.ratePct}% a yr` : '—'} />
          <Stat label={card ? (d.paymentAssumed ? 'Min. payment' : 'You pay') : 'EMI'} value={d.payment ? inrC(d.payment) : '—'} />
          <Stat label="Paid off" value={d.payoffDate ? monthYear(d.payoffDate) : '—'} sub={d.months !== null ? formatMonths(d.months) : undefined} />
        </View>
      </Card>

      {d.owed === 0 ? (
        <Card style={{ flexDirection: 'row', gap: 12, backgroundColor: `${t.income}14`, borderColor: 'transparent' }}>
          <Icon name="party-popper" color={t.income} />
          <Text variant="bodyMedium" style={{ flex: 1 }}>
            {card ? 'Nothing owed on this card.' : 'This loan is fully repaid. Collect the closure letter and original documents, then archive it from Edit.'}
          </Text>
        </Card>
      ) : d.needsDetails ? (
        <Card style={{ gap: 8 }}>
          <Note icon="information-outline">Add the interest rate and EMI to see the payoff date, the interest still to pay and what prepaying saves.</Note>
          <Button mode="contained-tonal" icon="pencil-outline" onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })}>
            Add details
          </Button>
        </Card>
      ) : d.neverRepaid ? (
        <Card style={{ flexDirection: 'row', gap: 12, backgroundColor: `${t.expense}14`, borderColor: 'transparent' }}>
          <Icon name="alert-outline" color={t.expense} />
          <Text variant="bodyMedium" style={{ flex: 1 }}>
            {`${inr(d.payment!)} a month doesn’t cover the interest of about ${inr(Math.round((d.owed * d.ratePct!) / 1200))}, so what you owe keeps growing. Pay more each month.`}
          </Text>
        </Card>
      ) : schedule ? (
        <Card style={{ gap: 8 }}>
          <Text variant="titleSmall" style={{ fontWeight: '700' }}>
            Still to pay
          </Text>
          <Text variant="bodyMedium">{`${inr(schedule.totalPaid)} over ${formatMonths(schedule.months!)}: ${inr(d.owed)} principal and ${inr(schedule.totalInterest)} interest.`}</Text>
          <StackedBar
            parts={[
              { value: d.owed, color: theme.colors.primary },
              { value: schedule.totalInterest, color: t.expense },
            ]}
          />
          <View style={[styles.row, { gap: 16 }]}>
            <Legend color={theme.colors.primary} label="Principal" />
            <Legend color={t.expense} label="Interest" />
          </View>
          {chart ? (
            <View style={{ marginTop: 8 }}>
              <NetWorthLine data={chart} width={Math.min(width, 720) - 32} />
            </View>
          ) : null}
        </Card>
      ) : null}

      {stale ? (
        <Card style={{ flexDirection: 'row', gap: 12, backgroundColor: `${t.warning}14`, borderColor: 'transparent' }}>
          <Icon name="calendar-alert" color={t.warning} />
          <View style={{ flex: 1, gap: 6 }}>
            <Text variant="bodyMedium">
              {lastPaid ? `No EMI recorded since ${formatDate(lastPaid)}.` : 'No EMI recorded yet.'} Record each EMI below, or set it up once as a recurring
              payment into this loan: the app then splits every EMI into interest and principal on its own.
            </Text>
            <Button
              mode="contained-tonal"
              icon="calendar-sync-outline"
              style={{ alignSelf: 'flex-start' }}
              onPress={() => router.push({ pathname: '/recurring/edit', params: { loanId: a.id } })}
            >
              Set up recurring EMI
            </Button>
          </View>
        </Card>
      ) : null}

      {d.owed > 0 ? (
        <>
          <SectionTitle title={card ? 'Record a payment' : 'Record an EMI'} />
          <Card style={{ gap: 10 }}>
            <Text variant="labelLarge">Paid from</Text>
            <View style={styles.chips}>
              {payFrom.map((acc) => (
                <Chip key={acc.id} selected={fromId === acc.id} onPress={() => setFromId(acc.id)}>
                  {acc.name}
                </Chip>
              ))}
            </View>
            <View style={[styles.row, { gap: 8 }]}>
              <TextInput mode="outlined" label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} style={{ flex: 1 }} />
              <TextInput mode="outlined" label="Date" placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} style={{ flex: 1 }} />
            </View>
            {preview ? (
              <Text variant="bodySmall" style={muted(theme)}>
                {`${inr(preview.interest)} interest (an “EMI & loans” expense) + ${inr(preview.principal)} off what you owe.`}
              </Text>
            ) : null}
            {payMsg ? <HelperText type={payMsg.error ? 'error' : 'info'} style={{ paddingHorizontal: 0 }}>{payMsg.text}</HelperText> : null}
            <Button mode="contained" icon="check" onPress={pay}>
              Record payment
            </Button>
          </Card>
        </>
      ) : null}

      {!d.needsDetails && !d.neverRepaid && d.owed > 0 ? (
        <>
          <SectionTitle title="Prepayment simulator" />
          <Card style={{ gap: 12 }}>
            <Field label="Pay off now (lump sum)" prefix="₹" value={lump} onChange={setLump} chips={['0', '50,000', '1,00,000', '5,00,000'].map((v) => ({ label: v === '0' ? 'None' : `₹${v}`, value: v }))} />
            <SegmentedButtons
              value={mode}
              onValueChange={(v) => setMode(v as PrepayMode)}
              buttons={[
                { value: 'tenure', label: 'Finish sooner', icon: 'calendar-clock' },
                { value: 'emi', label: 'Lower EMI', icon: 'arrow-down' },
              ]}
            />
            {mode === 'tenure' ? (
              <Field label="Extra every month" prefix="₹" value={extra} onChange={setExtra} chips={['0', '2,000', '5,000', '10,000'].map((v) => ({ label: v === '0' ? 'None' : `+₹${v}`, value: v }))} />
            ) : null}
            {prepay ? (
              <View style={[styles.result, { backgroundColor: `${t.income}14` }]}>
                <Text variant="labelLarge" style={{ color: t.income }}>
                  Interest saved
                </Text>
                <Text variant="headlineSmall" style={{ fontWeight: '800', color: t.income }}>
                  {inr(prepay.interestSaved)}
                </Text>
                {prepay.after.months === 0 ? (
                  <Text variant="bodyMedium">That clears the loan today.</Text>
                ) : mode === 'tenure' ? (
                  <Text variant="bodyMedium">
                    {`Paid off by ${monthYear(addMonths(todayISO, prepay.after.months!))}, ${formatMonths(prepay.monthsSaved)} sooner${extraP > 0 ? `, paying ${inr(prepay.after.emi)} a month` : ''}.`}
                  </Text>
                ) : (
                  <Text variant="bodyMedium">{`EMI drops to ${inr(prepay.after.emi)} (${inr(d.payment! - prepay.after.emi)} less), same end date.`}</Text>
                )}
                {lumpP > 0 && prepay.interestSaved > 0 ? (
                  <Text variant="bodySmall" style={muted(theme)}>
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
          </Card>
        </>
      ) : null}

      {!card && (fy.interest > 0 || fy.principal > 0) ? (
        <>
          <SectionTitle title={`This financial year (from ${formatDate(fy.from)})`} />
          <Card style={{ gap: 8 }}>
            <View style={[styles.row, { gap: 8 }]}>
              <Stat label="Principal repaid" value={inrC(fy.principal)} />
              <Stat label="Interest paid" value={inrC(fy.interest)} />
            </View>
            {kind.tax ? <Note icon="file-document-outline">{kind.tax}</Note> : null}
          </Card>
        </>
      ) : null}

      {payments.length ? (
        <>
          <SectionTitle title="Payments" />
          <Card padded={false}>
            {payments.map((p, i) => (
              <View key={p.id} style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyMedium">{formatDate(p.date)}</Text>
                  {p.interest ? (
                    <Text variant="bodySmall" style={muted(theme)}>
                      {`${inr(p.principal)} principal · ${inr(p.interest)} interest`}
                    </Text>
                  ) : null}
                </View>
                <Money value={p.principal + p.interest} variant="bodyMedium" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle title="Match the lender’s statement" />
      <Card style={{ gap: 8 }}>
        <Text variant="bodySmall" style={muted(theme)}>
          If the outstanding in your bank’s app differs (rate changes, charges, payments not recorded here), enter it to correct what you owe.
        </Text>
        <View style={[styles.row, { gap: 8 }]}>
          <TextInput
            mode="outlined"
            label="Owed today (₹)"
            keyboardType="decimal-pad"
            value={outstanding}
            onChangeText={setOutstandingText}
            style={{ flex: 1 }}
          />
          <Button mode="outlined" onPress={updateOutstanding}>
            Update
          </Button>
        </View>
        {outMsg ? <HelperText type={outMsg.error ? 'error' : 'info'} style={{ paddingHorizontal: 0 }}>{outMsg.text}</HelperText> : null}
      </Card>
      {a.isPrivate ? (
        <Note icon="lock-outline">Private to this phone: not sent to your partner.</Note>
      ) : null}
    </ScrollView>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelSmall" style={muted(theme)} numberOfLines={1}>
        {label}
      </Text>
      <Text variant="titleMedium" style={{ fontWeight: '700' }} numberOfLines={1}>
        {value}
      </Text>
      {sub ? (
        <Text variant="labelSmall" style={muted(theme)}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  result: { borderRadius: 16, padding: 14, gap: 4 },
});
