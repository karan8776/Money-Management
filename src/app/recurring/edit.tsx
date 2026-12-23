import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Frequency, TxKind } from '@/db/schema';
import { addDays, addMonths, formatDate, today } from '@/domain/dates';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { postDueRecurring, deleteRecurring, listRecurring, saveRecurring } from '@/repos/recurring';
import { linkPayments, recurringSuggestions, ruleFromSuggestion } from '@/repos/recurring-detect';
import { DEVICE, listAccounts, listCategories, listMembers } from '@/repos/setup';
import { rescheduleReminders } from '@/platform/reminders';
import { usePayBack } from '@/ui/between';
import { useStore } from '@/ui/data';
import { Button, Callout, Chip, Choices, Field, Hint, IconButton, Section, SegmentedControl, ToggleRow } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { useTokens } from '@/ui/theme';
import { layout, radius, space, type } from '@/ui/tokens';

const TEMPLATES: { name: string; kind: TxKind; category: string; day?: number }[] = [
  { name: 'Rent', kind: 'expense', category: 'cat-rent', day: 5 },
  { name: 'Home loan EMI', kind: 'expense', category: 'cat-emi', day: 5 },
  { name: 'SIP', kind: 'expense', category: 'cat-investments', day: 10 },
  { name: 'Salary', kind: 'income', category: 'cat-salary', day: 1 },
  { name: 'Maid salary', kind: 'expense', category: 'cat-help', day: 1 },
  { name: 'Mobile & internet', kind: 'expense', category: 'cat-telecom' },
  { name: 'Netflix / OTT', kind: 'expense', category: 'cat-subscriptions' },
  { name: 'School fees', kind: 'expense', category: 'cat-education' },
];

export default function EditRecurring() {
  const store = useStore();
  const p = useTokens();
  // `name` and `categoryId` prefill a new rule (e.g. from the cash-flow forecast's "add rent as a bill");
  // `suggestion` fills in everything from a regular payment found in past transactions.
  const { id, loanId, suggestion, ...prefill } = useLocalSearchParams<{
    id?: string;
    loanId?: string;
    suggestion?: string;
    name?: string;
    categoryId?: string;
  }>();
  const existing = id ? listRecurring(store).find((r) => r.id === id) : undefined;
  const [found] = useState(() => (!existing && suggestion ? recurringSuggestions(store, today()).find((x) => x.key === suggestion) : undefined));
  const from = found ? ruleFromSuggestion(found) : existing;
  const accounts = useMemo(() => listAccounts(store), [store]);
  // Opened from a loan: an EMI transfer into it.
  const loan = !existing && loanId ? accounts.find((a) => a.id === loanId) : undefined;
  const payFrom = accounts.find((a) => a.tracked && a.type === 'bank') ?? accounts.find((a) => a.tracked && a.id !== loanId);
  const members = useMemo(() => listMembers(store), [store]);

  const [name, setName] = useState(from?.name ?? (loan ? `${loan.name} EMI` : (prefill.name ?? '')));
  const [kind, setKind] = useState<TxKind>(from?.kind ?? (loan ? 'transfer' : 'expense'));
  const [amount, setAmount] = useState(from ? paiseToInput(from.amount) : loan?.emi ? paiseToInput(loan.emi) : '');
  const [categoryId, setCategoryId] = useState<string | null>(from?.categoryId ?? (loan ? null : (prefill.categoryId ?? null)));
  const [accountId, setAccountId] = useState(
    from?.accountId ?? (loan ? payFrom?.id : null) ?? store.getDevice(DEVICE.lastAccountId) ?? accounts.find((a) => a.tracked)?.id ?? '',
  );
  const [toAccountId, setToAccountId] = useState<string | null>(from?.toAccountId ?? loan?.id ?? null);
  const [memberId, setMemberId] = useState<string | null>(from ? from.memberId : store.getDevice(DEVICE.meMemberId));
  const [forMemberId, setForMemberId] = useState<string | null>(from?.forMemberId ?? null);
  // A rule repeats, so it starts off rather than following today's balance.
  const [payBackOn, setPayBackOn] = useState(from?.payBack ?? false);
  const [frequency, setFrequency] = useState<Frequency>(from?.frequency ?? 'monthly');
  const [interval, setEvery] = useState(String(from?.interval ?? 1));
  const [nextDate, setNextDate] = useState(from?.nextDate ?? today());
  const [autoPost, setAutoPost] = useState(from?.autoPost ?? true);
  const [remindDays, setRemindDays] = useState(from?.remindDaysBefore ?? 1);
  const [active, setActive] = useState(existing?.active ?? true);
  const [error, setError] = useState<string | null>(null);

  // Money to or from an account you only send money to: its owner is the other side, so you are this one.
  const viaMember = kind === 'transfer' && accounts.some((a) => !a.tracked && (a.id === accountId || a.id === toAccountId));
  const payer = viaMember ? store.getDevice(DEVICE.meMemberId) : memberId;
  const payBack = usePayBack({ kind, accountId, toAccountId, memberId: payer, forMemberId }, members, payBackOn);

  const cats = useMemo(() => listCategories(store, kind === 'income' ? 'income' : 'expense'), [store, kind]);

  function applyTemplate(tpl: (typeof TEMPLATES)[number]) {
    setName(tpl.name);
    setKind(tpl.kind);
    setCategoryId(tpl.category);
    if (tpl.day) {
      const t = today();
      const candidate = `${t.slice(0, 8)}${String(tpl.day).padStart(2, '0')}`;
      setNextDate(candidate >= t ? candidate : addMonths(candidate, 1, tpl.day));
    }
  }

  function save() {
    setError(null);
    const paise = parseRupeesToPaise(amount);
    if (!paise) return setError('Enter an amount.');
    try {
      const ruleId = saveRecurring(
        store,
        {
          name,
          kind,
          amount: paise,
          accountId,
          toAccountId: kind === 'transfer' ? toAccountId : null,
          categoryId: kind === 'transfer' ? null : categoryId,
          memberId: payer,
          forMemberId: kind === 'expense' ? forMemberId : null,
          payBack: payBack?.value ?? false,
          // Kept from the rule (or the payments it was found from), so statements and SMS still match it.
          merchant: from?.merchant ?? null,
          note: from?.note ?? null,
          frequency,
          interval: Math.max(1, Number(interval) || 1),
          dayOfMonth: frequency === 'monthly' || frequency === 'yearly' ? Number(nextDate.slice(8)) : null,
          nextDate,
          endDate: existing?.endDate ?? null,
          autoPost,
          remindDaysBefore: remindDays,
          active,
        },
        existing?.id,
      );
      if (found) linkPayments(store, ruleId, found.paymentIds);
      postDueRecurring(store, today());
      rescheduleReminders(store).catch(() => undefined);
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const toLoan = accounts.find((a) => a.id === toAccountId);
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit recurring item' : 'New recurring item' }} />
      {found ? (
        <Callout
          icon="calendar-search"
          title={`Found from ${found.count} payments`}
          body={`${[
            found.merchant ? `${found.kind === 'income' ? 'From' : 'To'} “${found.merchant}”` : null,
            `${formatDate(found.firstDate)} to ${formatDate(found.lastDate)}`,
            found.steady ? null : `${formatINR(found.minAmount)}–${formatINR(found.maxAmount)}`,
          ]
            .filter(Boolean)
            .join(' · ')}. Check the details; those payments are linked to this bill when you save.`}
        />
      ) : !existing ? (
        <Choices label="Quick start">
          {TEMPLATES.map((tpl) => (
            <Chip key={tpl.name} compact icon="plus" selected={name === tpl.name} onPress={() => applyTemplate(tpl)}>
              {tpl.name}
            </Chip>
          ))}
        </Choices>
      ) : null}

      <Section>
        <SegmentedControl
          value={kind}
          onValueChange={setKind}
          buttons={[
            { value: 'expense', label: 'Expense' },
            { value: 'income', label: 'Income' },
            { value: 'transfer', label: 'Transfer' },
          ]}
        />
        <Field label="Name" placeholder="Rent, SIP – Index fund, Netflix…" value={name} onChangeText={setName} />
        <Field label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      </Section>

      <Section title={kind === 'transfer' ? 'Money moves' : 'Where it goes'}>
        {kind !== 'transfer' ? (
          <Choices label="Category">
            {cats.map((c) => (
              <Chip key={c.id} compact selected={categoryId === c.id} onPress={() => setCategoryId(c.id)}>
                {c.name}
              </Chip>
            ))}
          </Choices>
        ) : null}
        <Choices label={kind === 'transfer' ? 'From account' : 'Account'}>
          {accounts.map((a) => (
            <Chip key={a.id} compact selected={accountId === a.id} onPress={() => setAccountId(a.id)}>
              {a.name}
            </Chip>
          ))}
        </Choices>
        {kind === 'transfer' ? (
          <>
            <Choices label="To account">
              {accounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <Chip key={a.id} compact selected={toAccountId === a.id} onPress={() => setToAccountId(a.id)}>
                    {a.name}
                  </Chip>
                ))}
            </Choices>
            {toLoan?.type === 'loan' ? (
              <Hint>
                {toLoan.rateBp
                  ? 'Each EMI is split into interest (an “EMI & loans” expense) and principal, which lowers what you owe.'
                  : 'Add the loan’s interest rate (Accounts → the loan → Edit) so each EMI is split into interest and principal.'}
              </Hint>
            ) : null}
          </>
        ) : categoryId === 'cat-emi' && accounts.some((a) => a.type === 'loan') ? (
          <Callout
            icon="bank-outline"
            title="Paying a loan you track here?"
            body="Choose Transfer and the loan as “To account”, so the debt planner sees what you owe go down."
          />
        ) : null}
        {members.length > 1 && !viaMember ? (
          <Choices label="Who pays / receives">
            {members.map((m) => (
              <Chip key={m.id} compact emoji={m.emoji} selected={memberId === m.id} onPress={() => setMemberId(m.id)}>
                {m.name}
              </Chip>
            ))}
          </Choices>
        ) : null}
        {members.length > 1 && kind === 'expense' ? (
          <Choices label="For">
            <Chip compact icon="account-group-outline" selected={forMemberId === null} onPress={() => setForMemberId(null)}>
              Household
            </Chip>
            {members.map((m) => (
              <Chip key={m.id} compact emoji={m.emoji} selected={forMemberId === m.id} onPress={() => setForMemberId(m.id)} accessibilityLabel={`For ${m.name}`}>
                {m.name}
              </Chip>
            ))}
          </Choices>
        ) : null}
        {payBack ? <ToggleRow title={payBack.title} description={payBack.description} value={payBack.value} onValueChange={setPayBackOn} /> : null}
      </Section>

      <Section title="Schedule">
        <SegmentedControl
          value={frequency}
          onValueChange={setFrequency}
          buttons={[
            { value: 'weekly', label: 'Weekly' },
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly' },
          ]}
        />
        <Field dense label="Every how many (e.g. 3 = quarterly for monthly)" keyboardType="number-pad" value={interval} onChangeText={setEvery} />
        <View style={{ gap: space.sm }}>
          <Text style={[type.label, { color: p.inkMuted }]}>Next due</Text>
          <View style={[styles.dateRow, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
            <IconButton icon="chevron-left" onPress={() => setNextDate((d) => addDays(d, -1))} accessibilityLabel="A day earlier" feedback="select" />
            <Text style={[type.title, { color: p.ink, flex: 1, textAlign: 'center' }]}>{formatDate(nextDate)}</Text>
            <IconButton icon="chevron-right" onPress={() => setNextDate((d) => addDays(d, 1))} accessibilityLabel="A day later" feedback="select" />
          </View>
          <Button compact mode="text" icon="calendar-arrow-right" onPress={() => setNextDate((d) => addMonths(d, 1))} style={{ alignSelf: 'center' }}>
            A month later
          </Button>
        </View>
      </Section>

      <Section title="Recording & reminders">
        <ToggleRow
          title="Record automatically"
          description={autoPost ? 'Added on the due date without asking.' : 'Only remind; you tap “Mark paid”.'}
          value={autoPost}
          onValueChange={setAutoPost}
        />
        <Choices label="Remind me">
          {[0, 1, 2, 3, 7].map((d) => (
            <Chip key={d} compact selected={remindDays === d} onPress={() => setRemindDays(d)}>
              {d === 0 ? 'On the day' : `${d} day${d > 1 ? 's' : ''} before`}
            </Chip>
          ))}
        </Choices>
        {existing ? (
          <ToggleRow
            title="Active"
            description={active ? undefined : 'Paused: nothing is recorded or reminded.'}
            value={active}
            onValueChange={setActive}
          />
        ) : null}
      </Section>

      <View style={{ gap: space.md }}>
        <Hint error>{error}</Hint>
        <Button mode="contained" icon="check" onPress={save} style={{ alignSelf: 'stretch' }}>
          Save
        </Button>
        {existing ? (
          <Button
            danger
            icon="delete-outline"
            onPress={() => {
              deleteRecurring(store, existing.id);
              goBack();
            }}
            style={{ alignSelf: 'center' }}
          >
            Delete (past entries stay)
          </Button>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.xxl, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  dateRow: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, padding: space.xs },
});
