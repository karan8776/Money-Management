import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Checkbox, Chip, Dialog, HelperText, IconButton, Portal, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import type { TxKind } from '@/db/schema';
import { addDays, formatDayHeading, today } from '@/domain/dates';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { acceptCorrection, correctionOffer, type CorrectionOffer } from '@/repos/categorize';
import { DEVICE, listAccounts, listCategories, listMembers } from '@/repos/setup';
import {
  addTransaction,
  deleteTransaction,
  duplicateTransaction,
  getTransaction,
  merchantSuggestions,
  recentCategoryIds,
  suggestCategory,
  updateTransaction,
} from '@/repos/transactions';
import { CategoryAvatar, muted, useTone } from '@/ui/components';
import { useStore } from '@/ui/data';
import { goBack } from '@/ui/nav';

export default function AddTransaction() {
  const store = useStore();
  const theme = useTheme();
  const t = useTone();
  const params = useLocalSearchParams<{ id?: string; kind?: TxKind; toAccountId?: string }>();
  const editing = params.id ? getTransaction(store, params.id) : undefined;

  const accounts = useMemo(() => listAccounts(store), [store]);
  const members = useMemo(() => listMembers(store), [store]);
  const meId = store.getDevice(DEVICE.meMemberId);
  const lastAccount = store.getDevice(DEVICE.lastAccountId);

  const [kind, setKind] = useState<TxKind>(editing?.kind ?? params.kind ?? 'expense');
  const [amount, setAmount] = useState(editing ? paiseToInput(editing.amount) : '');
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null);
  const [categoryTouched, setCategoryTouched] = useState(!!editing);
  const [merchant, setMerchant] = useState(editing?.merchant ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [date, setDate] = useState(editing?.date ?? today());
  const presetTo = accounts.find((a) => a.id === params.toAccountId)?.id ?? null;
  const [accountId, setAccountId] = useState(
    editing?.accountId ??
      (accounts.find((a) => a.id === lastAccount && a.id !== presetTo)?.id || accounts.find((a) => a.id !== presetTo)?.id || ''),
  );
  const [toAccountId, setToAccountId] = useState<string | null>(editing?.toAccountId ?? presetTo);
  const [memberId, setMemberId] = useState<string | null>(editing?.memberId ?? meId);
  const [isShared, setIsShared] = useState(editing?.isShared ?? true);
  const [showAllCats, setShowAllCats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  // After a category is changed on an existing transaction: offer a rule for the payee and to change its other transactions.
  const [offer, setOffer] = useState<CorrectionOffer | null>(null);
  const [offerRule, setOfferRule] = useState(true);
  const [offerOthers, setOfferOthers] = useState(true);

  const catKind = kind === 'income' ? 'income' : 'expense';
  const categories = useMemo(() => listCategories(store, catKind), [store, catKind]);
  const recent = useMemo(() => recentCategoryIds(store, catKind, 8), [store, catKind]);
  const ordered = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const first = recent.map((id) => byId.get(id)).filter((c) => !!c);
    const rest = categories.filter((c) => !recent.includes(c.id));
    return [...first, ...rest];
  }, [categories, recent]);
  const visibleCats = showAllCats ? ordered : ordered.slice(0, 8);
  const suggestions = useMemo(() => merchantSuggestions(store, merchant), [store, merchant]);

  function onMerchant(m: string, forKind: TxKind = kind) {
    setMerchant(m);
    if (!categoryTouched && forKind !== 'transfer') {
      const s = suggestCategory(store, m, forKind === 'income' ? 'income' : 'expense');
      if (s) setCategoryId(s);
    }
  }

  function save(addAnother: boolean) {
    setError(null);
    const paise = parseRupeesToPaise(amount);
    if (!paise) return setError('Enter an amount, like 450 or 1299.50');
    try {
      const input = {
        date,
        amount: paise,
        kind,
        accountId,
        toAccountId,
        categoryId: kind === 'transfer' ? null : categoryId,
        memberId,
        merchant,
        note,
        isShared,
      };
      if (editing) {
        updateTransaction(store, editing.id, input);
        if (input.categoryId && input.categoryId !== editing.categoryId) {
          const o = correctionOffer(store, { id: editing.id, merchant: input.merchant.trim(), kind, categoryId: input.categoryId, note: input.note });
          if (o) {
            setOfferRule(o.offerRule);
            setOfferOthers(o.others.length > 0 && !!o.othersCategoryId);
            setOffer(o);
            return;
          }
        }
      } else addTransaction(store, input);
      if (addAnother) {
        setAmount('');
        setMerchant('');
        setNote('');
        setCategoryId(null);
        setCategoryTouched(false);
        setSavedCount((n) => n + 1);
      } else goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const kindColor = kind === 'income' ? t.income : kind === 'transfer' ? t.transfer : t.expense;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: editing ? 'Edit transaction' : 'Add transaction' }} />
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <SegmentedButtons
          value={kind}
          onValueChange={(v) => {
            setKind(v as TxKind);
            setCategoryId(null);
            setCategoryTouched(false);
            if (merchant) onMerchant(merchant, v as TxKind);
          }}
          buttons={[
            { value: 'expense', label: 'Expense', icon: 'arrow-up' },
            { value: 'income', label: 'Income', icon: 'arrow-down' },
            { value: 'transfer', label: 'Transfer', icon: 'swap-horizontal' },
          ]}
        />

        <View style={styles.amountRow}>
          <Text style={[styles.rupee, { color: kindColor }]}>₹</Text>
          <TextInput
            value={amount}
            onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))}
            placeholder="0"
            keyboardType="decimal-pad"
            autoFocus={!editing}
            mode="flat"
            style={[styles.amount, { color: kindColor }]}
            contentStyle={[styles.amountText, { color: kindColor }]}
            underlineColor="transparent"
            activeUnderlineColor="transparent"
            accessibilityLabel="Amount"
          />
        </View>
        {savedCount ? (
          <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
            Saved {savedCount}. Add the next one.
          </Text>
        ) : null}
        {!editing && !amount ? (
          <Button compact icon="message-text-outline" onPress={() => router.replace('/import/text')} style={{ alignSelf: 'center' }}>
            Paste a bank SMS instead
          </Button>
        ) : null}

        {kind !== 'transfer' ? (
          <>
            <TextInput mode="outlined" label={kind === 'income' ? 'From (e.g. employer)' : 'Paid to (shop, app, person)'} value={merchant} onChangeText={onMerchant} dense />
            {suggestions.length ? (
              <View style={styles.chips}>
                {suggestions.map((s) => (
                  <Chip key={s} compact onPress={() => onMerchant(s)} icon="history">
                    {s}
                  </Chip>
                ))}
              </View>
            ) : null}

            <Text variant="labelLarge" style={styles.label}>
              Category
            </Text>
            <View style={styles.catGrid}>
              {visibleCats.map((c) => {
                const selected = c.id === categoryId;
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => {
                      setCategoryId(c.id);
                      setCategoryTouched(true);
                    }}
                    style={[
                      styles.catCell,
                      { borderColor: selected ? c.color : 'transparent', backgroundColor: selected ? `${c.color}14` : 'transparent' },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={c.name}
                  >
                    <CategoryAvatar icon={c.icon} color={c.color} size={40} />
                    <Text variant="labelSmall" numberOfLines={2} style={styles.catLabel}>
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {ordered.length > 8 ? (
              <Button compact onPress={() => setShowAllCats((v) => !v)}>
                {showAllCats ? 'Fewer categories' : `All ${ordered.length} categories`}
              </Button>
            ) : null}
          </>
        ) : null}

        <Text variant="labelLarge" style={styles.label}>
          {kind === 'transfer' ? 'From account' : kind === 'income' ? 'Into account' : 'Paid from'}
        </Text>
        <View style={styles.chips}>
          {accounts.map((a) => (
            <Chip key={a.id} selected={a.id === accountId} showSelectedCheck onPress={() => setAccountId(a.id)}>
              {a.name}
            </Chip>
          ))}
        </View>

        {kind === 'transfer' ? (
          <>
            <Text variant="labelLarge" style={styles.label}>
              To account
            </Text>
            <View style={styles.chips}>
              {accounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <Chip key={a.id} selected={a.id === toAccountId} showSelectedCheck onPress={() => setToAccountId(a.id)}>
                    {a.name}
                  </Chip>
                ))}
            </View>
            <HelperText type="info">Use transfers for credit card bill payments, ATM withdrawals and moving money between accounts.</HelperText>
          </>
        ) : null}

        {members.length > 1 ? (
          <>
            <Text variant="labelLarge" style={styles.label}>
              {kind === 'income' ? 'Received by' : 'Paid by'}
            </Text>
            <View style={styles.chips}>
              {members.map((m) => (
                <Chip key={m.id} selected={m.id === memberId} showSelectedCheck onPress={() => setMemberId(m.id)}>
                  {`${m.emoji} ${m.name}`}
                </Chip>
              ))}
            </View>
          </>
        ) : null}

        <Text variant="labelLarge" style={styles.label}>
          Date
        </Text>
        <View style={[styles.chips, { alignItems: 'center' }]}>
          <Chip selected={date === today()} onPress={() => setDate(today())}>
            Today
          </Chip>
          <Chip selected={date === addDays(today(), -1)} onPress={() => setDate(addDays(today(), -1))}>
            Yesterday
          </Chip>
          <IconButton icon="chevron-left" size={18} onPress={() => setDate((d) => addDays(d, -1))} accessibilityLabel="Previous day" />
          <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
            {formatDayHeading(date)}
          </Text>
          <IconButton
            icon="chevron-right"
            size={18}
            disabled={date >= today()}
            onPress={() => setDate((d) => (d < today() ? addDays(d, 1) : d))}
            accessibilityLabel="Next day"
          />
        </View>

        {kind === 'expense' && members.length > 1 ? (
          <SegmentedButtons
            value={isShared ? 'shared' : 'personal'}
            onValueChange={(v) => setIsShared(v === 'shared')}
            density="small"
            buttons={[
              { value: 'shared', label: 'Household', icon: 'account-group-outline' },
              { value: 'personal', label: 'Personal', icon: 'account-outline' },
            ]}
          />
        ) : null}

        <TextInput mode="outlined" label="Note (optional)" value={note} onChangeText={setNote} dense />

        {error ? (
          <HelperText type="error" visible>
            {error}
          </HelperText>
        ) : null}

        <View style={styles.actions}>
          {!editing ? (
            <Button mode="outlined" onPress={() => save(true)} style={{ flex: 1 }} contentStyle={styles.btn}>
              Save & add more
            </Button>
          ) : null}
          <Button mode="contained" onPress={() => save(false)} style={{ flex: 1 }} contentStyle={styles.btn} buttonColor={kindColor}>
            Save
          </Button>
        </View>
        {editing ? (
          <View style={styles.actions}>
            <Button
              icon="content-copy"
              onPress={() => {
                duplicateTransaction(store, editing.id);
                goBack();
              }}
            >
              Duplicate for today
            </Button>
            <Button
              icon="delete-outline"
              textColor={theme.colors.error}
              onPress={() => {
                deleteTransaction(store, editing.id);
                goBack();
              }}
            >
              Delete
            </Button>
          </View>
        ) : null}
      </ScrollView>
      <CorrectionDialog
        offer={offer}
        rule={offerRule}
        others={offerOthers}
        onRule={setOfferRule}
        onOthers={setOfferOthers}
        onDone={(apply) => {
          if (apply && offer) acceptCorrection(store, offer, { rule: offerRule, others: offerOthers, accountId });
          setOffer(null);
          goBack();
        }}
      />
    </KeyboardAvoidingView>
  );
}

function CorrectionDialog(props: {
  offer: CorrectionOffer | null;
  rule: boolean;
  others: boolean;
  onRule: (v: boolean) => void;
  onOthers: (v: boolean) => void;
  onDone: (apply: boolean) => void;
}) {
  const store = useStore();
  const theme = useTheme();
  const { offer } = props;
  const names = useMemo(() => new Map(listCategories(store).map((c) => [c.id, c.name])), [store]);
  if (!offer) return null;
  const to = names.get(offer.categoryId) ?? 'this category';
  const n = offer.others.length;
  const from = offer.othersCategoryId ? names.get(offer.othersCategoryId) : null;
  return (
    <Portal>
      <Dialog visible onDismiss={() => props.onDone(false)} style={{ maxWidth: 520, alignSelf: 'center', width: '92%' }}>
        <Dialog.Title>{`${offer.merchant} → ${to}`}</Dialog.Title>
        <Dialog.Content style={{ paddingHorizontal: 8 }}>
          {offer.offerRule ? (
            <Checkbox.Item
              label={`Use ${to} for ${offer.merchant} from now on`}
              status={props.rule ? 'checked' : 'unchecked'}
              onPress={() => props.onRule(!props.rule)}
              position="leading"
              labelStyle={{ textAlign: 'left' }}
            />
          ) : null}
          {n ? (
            <Checkbox.Item
              label={`Also change ${n} other ${offer.merchant} ${n === 1 ? 'transaction' : 'transactions'}${from ? ` from ${from}` : offer.others.every((o) => !o.categoryId) ? ' without a category' : ''}`}
              status={props.others ? 'checked' : 'unchecked'}
              onPress={() => props.onOthers(!props.others)}
              position="leading"
              labelStyle={{ textAlign: 'left' }}
            />
          ) : null}
          <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 16, marginTop: 4 }]}>
            Rules are listed under More → Category rules, where you can change or remove them.
          </Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => props.onDone(false)}>Just this one</Button>
          <Button mode="contained" disabled={!props.rule && !props.others} onPress={() => props.onDone(true)}>
            Apply
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginVertical: 8 },
  rupee: { fontSize: 40, fontWeight: '300', marginRight: 4 },
  amount: { backgroundColor: 'transparent', minWidth: 120, maxWidth: 280 },
  amountText: { fontSize: 48, fontWeight: '700', textAlign: 'center' },
  label: { marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  catCell: { width: '25%', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 2, borderRadius: 14, borderWidth: 1.5, gap: 4 },
  catLabel: { textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 12, marginTop: 8, justifyContent: 'space-between' },
  btn: { paddingVertical: 6 },
});
