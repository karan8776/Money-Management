import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, SegmentedButtons, Switch, Text, TextInput, useTheme } from 'react-native-paper';

import type { Frequency, TxKind } from '@/db/schema';
import { addDays, addMonths, formatDate, today } from '@/domain/dates';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { postDueRecurring, deleteRecurring, listRecurring, saveRecurring } from '@/repos/recurring';
import { DEVICE, listAccounts, listCategories, listMembers } from '@/repos/setup';
import { rescheduleReminders } from '@/platform/reminders';
import { muted } from '@/ui/components';
import { useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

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
  const theme = useTheme();
  // `name` and `categoryId` prefill a new rule (e.g. from the cash-flow forecast's "add rent as a bill").
  const { id, loanId, ...prefill } = useLocalSearchParams<{ id?: string; loanId?: string; name?: string; categoryId?: string }>();
  const existing = id ? listRecurring(store).find((r) => r.id === id) : undefined;
  const accounts = useMemo(() => listAccounts(store), [store]);
  // Opened from a loan: an EMI transfer into it.
  const loan = !existing && loanId ? accounts.find((a) => a.id === loanId) : undefined;
  const payFrom = accounts.find((a) => a.type === 'bank') ?? accounts.find((a) => a.id !== loanId);
  const members = useMemo(() => listMembers(store), [store]);

  const [name, setName] = useState(existing?.name ?? (loan ? `${loan.name} EMI` : prefill.name ?? ''));
  const [kind, setKind] = useState<TxKind>(existing?.kind ?? (loan ? 'transfer' : 'expense'));
  const [amount, setAmount] = useState(existing ? paiseToInput(existing.amount) : loan?.emi ? paiseToInput(loan.emi) : '');
  const [categoryId, setCategoryId] = useState<string | null>(existing?.categoryId ?? (loan ? null : prefill.categoryId ?? null));
  const [accountId, setAccountId] = useState(existing?.accountId ?? (loan ? payFrom?.id : null) ?? store.getDevice(DEVICE.lastAccountId) ?? accounts[0]?.id ?? '');
  const [toAccountId, setToAccountId] = useState<string | null>(existing?.toAccountId ?? loan?.id ?? null);
  const [memberId, setMemberId] = useState<string | null>(existing?.memberId ?? store.getDevice(DEVICE.meMemberId));
  const [frequency, setFrequency] = useState<Frequency>(existing?.frequency ?? 'monthly');
  const [interval, setEvery] = useState(String(existing?.interval ?? 1));
  const [nextDate, setNextDate] = useState(existing?.nextDate ?? today());
  const [autoPost, setAutoPost] = useState(existing?.autoPost ?? true);
  const [remindDays, setRemindDays] = useState(existing?.remindDaysBefore ?? 1);
  const [active, setActive] = useState(existing?.active ?? true);
  const [error, setError] = useState<string | null>(null);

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
      saveRecurring(
        store,
        {
          name,
          kind,
          amount: paise,
          accountId,
          toAccountId: kind === 'transfer' ? toAccountId : null,
          categoryId: kind === 'transfer' ? null : categoryId,
          memberId,
          merchant: null,
          note: null,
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
      postDueRecurring(store, today());
      rescheduleReminders(store).catch(() => undefined);
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit recurring item' : 'New recurring item' }} />
      {!existing ? (
        <>
          <Text variant="labelLarge">Quick start</Text>
          <View style={styles.chips}>
            {TEMPLATES.map((tpl) => (
              <Chip key={tpl.name} compact onPress={() => applyTemplate(tpl)}>
                {tpl.name}
              </Chip>
            ))}
          </View>
        </>
      ) : null}
      <SegmentedButtons
        value={kind}
        onValueChange={(v) => setKind(v as TxKind)}
        buttons={[
          { value: 'expense', label: 'Expense' },
          { value: 'income', label: 'Income' },
          { value: 'transfer', label: 'Transfer' },
        ]}
      />
      <TextInput mode="outlined" label="Name" placeholder="Rent, SIP – Index fund, Netflix…" value={name} onChangeText={setName} />
      <TextInput mode="outlined" label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />

      {kind !== 'transfer' ? (
        <>
          <Text variant="labelLarge">Category</Text>
          <View style={styles.chips}>
            {cats.map((c) => (
              <Chip key={c.id} compact selected={categoryId === c.id} onPress={() => setCategoryId(c.id)}>
                {c.name}
              </Chip>
            ))}
          </View>
        </>
      ) : null}

      <Text variant="labelLarge">{kind === 'transfer' ? 'From account' : 'Account'}</Text>
      <View style={styles.chips}>
        {accounts.map((a) => (
          <Chip key={a.id} compact selected={accountId === a.id} onPress={() => setAccountId(a.id)}>
            {a.name}
          </Chip>
        ))}
      </View>
      {kind === 'transfer' ? (
        <>
          <Text variant="labelLarge">To account</Text>
          <View style={styles.chips}>
            {accounts
              .filter((a) => a.id !== accountId)
              .map((a) => (
                <Chip key={a.id} compact selected={toAccountId === a.id} onPress={() => setToAccountId(a.id)}>
                  {a.name}
                </Chip>
              ))}
          </View>
          {accounts.find((a) => a.id === toAccountId)?.type === 'loan' ? (
            <Text variant="bodySmall" style={muted(theme)}>
              {accounts.find((a) => a.id === toAccountId)?.rateBp
                ? 'Each EMI is split into interest (an “EMI & loans” expense) and principal, which lowers what you owe.'
                : 'Add the loan’s interest rate (Accounts → the loan → Edit) so each EMI is split into interest and principal.'}
            </Text>
          ) : null}
        </>
      ) : categoryId === 'cat-emi' && accounts.some((a) => a.type === 'loan') ? (
        <Text variant="bodySmall" style={muted(theme)}>
          Paying a loan you track here? Choose Transfer and the loan as “To account”, so the debt planner sees what you owe go down.
        </Text>
      ) : null}

      {members.length > 1 ? (
        <>
          <Text variant="labelLarge">Who pays / receives</Text>
          <View style={styles.chips}>
            {members.map((m) => (
              <Chip key={m.id} compact selected={memberId === m.id} onPress={() => setMemberId(m.id)}>
                {`${m.emoji} ${m.name}`}
              </Chip>
            ))}
          </View>
        </>
      ) : null}

      <Text variant="labelLarge">Repeats</Text>
      <SegmentedButtons
        value={frequency}
        onValueChange={(v) => setFrequency(v as Frequency)}
        density="small"
        buttons={[
          { value: 'weekly', label: 'Weekly' },
          { value: 'monthly', label: 'Monthly' },
          { value: 'yearly', label: 'Yearly' },
        ]}
      />
      <TextInput mode="outlined" dense label="Every how many (e.g. 3 = quarterly for monthly)" keyboardType="number-pad" value={interval} onChangeText={setEvery} />

      <Text variant="labelLarge">Next due date</Text>
      <View style={[styles.chips, { alignItems: 'center' }]}>
        <Button compact icon="chevron-left" onPress={() => setNextDate((d) => addDays(d, -1))}>
          Day
        </Button>
        <Text variant="titleSmall" style={{ fontWeight: '700' }}>
          {formatDate(nextDate)}
        </Text>
        <Button compact icon="chevron-right" contentStyle={{ flexDirection: 'row-reverse' }} onPress={() => setNextDate((d) => addDays(d, 1))}>
          Day
        </Button>
        <Button compact onPress={() => setNextDate((d) => addMonths(d, 1))}>
          +1 month
        </Button>
      </View>

      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyLarge">Record automatically</Text>
          <Text variant="bodySmall" style={muted(theme)}>
            {autoPost ? 'Added on the due date without asking.' : 'Only remind; you tap “Mark paid”.'}
          </Text>
        </View>
        <Switch value={autoPost} onValueChange={setAutoPost} />
      </View>
      <Text variant="labelLarge">Remind me</Text>
      <View style={styles.chips}>
        {[0, 1, 2, 3, 7].map((d) => (
          <Chip key={d} compact selected={remindDays === d} onPress={() => setRemindDays(d)}>
            {d === 0 ? 'On the day' : `${d} day${d > 1 ? 's' : ''} before`}
          </Chip>
        ))}
      </View>
      {existing ? (
        <View style={styles.switchRow}>
          <Text variant="bodyLarge" style={{ flex: 1 }}>
            Active
          </Text>
          <Switch value={active} onValueChange={setActive} />
        </View>
      ) : null}

      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Button mode="contained" onPress={save} contentStyle={{ paddingVertical: 6 }}>
        Save
      </Button>
      {existing ? (
        <Button
          textColor={theme.colors.error}
          onPress={() => {
            deleteRecurring(store, existing.id);
            goBack();
          }}
        >
          Delete (past entries stay)
        </Button>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
