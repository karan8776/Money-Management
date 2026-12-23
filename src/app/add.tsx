import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { TextInput } from 'react-native-paper';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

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
import { usePayBack } from '@/ui/between';
import { CategoryAvatar, Icon, useTone } from '@/ui/components';
import { useStore } from '@/ui/data';
import { haptic } from '@/ui/haptics';
import { AmountPad, AnimatedAmount, Button, Chip, IconButton, keypadText, ListRow, Pressable, SegmentedControl, Sheet, Toggle, ToggleRow, useShake } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { fadeIn, spring } from '@/ui/motion';
import { useTokens } from '@/ui/theme';
import { radius, space, type } from '@/ui/tokens';

const QUICK_CATS = 6;

export default function AddTransaction() {
  const store = useStore();
  const p = useTokens();
  const t = useTone();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; kind?: TxKind; toAccountId?: string; accountId?: string; amount?: string; payBack?: string }>();
  const editing = params.id ? getTransaction(store, params.id) : undefined;

  const accounts = useMemo(() => listAccounts(store), [store]);
  const members = useMemo(() => listMembers(store), [store]);
  const meId = store.getDevice(DEVICE.meMemberId);
  const lastAccount = store.getDevice(DEVICE.lastAccountId);

  const [kind, setKind] = useState<TxKind>(editing?.kind ?? params.kind ?? 'expense');
  const [amount, setAmount] = useState(editing ? paiseToInput(editing.amount) : (params.amount ?? ''));
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null);
  const [categoryTouched, setCategoryTouched] = useState(!!editing);
  const [merchant, setMerchant] = useState(editing?.merchant ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [date, setDate] = useState(editing?.date ?? today());
  const presetTo = accounts.find((a) => a.id === params.toAccountId)?.id ?? null;
  // Never starts from an account you only send money to.
  const payable = accounts.filter((a) => a.tracked && a.id !== presetTo);
  const [accountId, setAccountId] = useState(
    () =>
      editing?.accountId ??
      accounts.find((a) => a.id === params.accountId)?.id ??
      payable.find((a) => a.id === lastAccount)?.id ??
      payable[0]?.id ??
      '',
  );
  const [toAccountId, setToAccountId] = useState<string | null>(editing?.toAccountId ?? presetTo);
  const [memberId, setMemberId] = useState<string | null>(editing?.memberId ?? meId);
  // Who an expense was for: null = the household. "Personal" expenses are for the person who paid.
  const [forMemberId, setForMemberId] = useState<string | null>(editing ? (editing.forMemberId ?? (editing.isShared ? null : editing.memberId)) : null);
  const [payBackChoice, setPayBackChoice] = useState<boolean | null>(editing ? editing.payBack : params.payBack ? params.payBack === '1' : null);
  const [catSheet, setCatSheet] = useState(false);
  // The keypad is open to start a new entry, then steps aside for the form. Tapping the amount brings it back.
  const [padOpen, setPadOpen] = useState(!editing && !params.amount);
  const formRef = useRef<ScrollViewInstance>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [shakeStyle, shake] = useShake();
  // After a category is changed on an existing transaction: offer a rule for the payee and to change its other transactions.
  const [offer, setOffer] = useState<CorrectionOffer | null>(null);
  const [offerRule, setOfferRule] = useState(true);
  const [offerOthers, setOfferOthers] = useState(true);

  // Money to or from an account you only send money to: its owner is the other side, so you are this one.
  const viaMember = kind === 'transfer' && accounts.some((a) => !a.tracked && (a.id === accountId || a.id === toAccountId));
  const payer = viaMember ? meId : memberId;
  const payBack = usePayBack({ kind, accountId, toAccountId, memberId: payer, forMemberId }, members, payBackChoice, editing?.id);

  const catKind = kind === 'income' ? 'income' : 'expense';
  const categories = useMemo(() => listCategories(store, catKind), [store, catKind]);
  const recent = useMemo(() => recentCategoryIds(store, catKind, 8), [store, catKind]);
  const ordered = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const first = recent.map((id) => byId.get(id)).filter((c) => !!c);
    const rest = categories.filter((c) => !recent.includes(c.id));
    return [...first, ...rest];
  }, [categories, recent]);
  const selectedCat = categories.find((c) => c.id === categoryId);
  // The quick row: the chosen category first, then the most used.
  const quickCats = useMemo(() => {
    const top = ordered.slice(0, QUICK_CATS);
    return selectedCat && !top.some((c) => c.id === selectedCat.id) ? [selectedCat, ...top.slice(0, QUICK_CATS - 1)] : top;
  }, [ordered, selectedCat]);
  const suggestions = useMemo(() => merchantSuggestions(store, merchant), [store, merchant]);

  function openPad() {
    Keyboard.dismiss();
    setPadOpen(true);
  }
  const closePad = () => setPadOpen(false);

  function onMerchant(m: string, forKind: TxKind = kind) {
    setMerchant(m);
    if (!categoryTouched && forKind !== 'transfer') {
      const s = suggestCategory(store, m, forKind === 'income' ? 'income' : 'expense');
      if (s) setCategoryId(s);
    }
  }

  function pickCategory(id: string) {
    haptic.select();
    setCategoryId(id);
    setCategoryTouched(true);
  }

  function save(addAnother: boolean) {
    setError(null);
    const paise = parseRupeesToPaise(amount);
    if (!paise) {
      shake();
      openPad();
      return setError('Enter an amount first');
    }
    try {
      const input = {
        date,
        amount: paise,
        kind,
        accountId,
        toAccountId,
        categoryId: kind === 'transfer' ? null : categoryId,
        memberId: payer,
        forMemberId: kind === 'expense' ? forMemberId : null,
        payBack: payBack?.value ?? false,
        merchant,
        note,
        isShared: kind !== 'expense' || !forMemberId,
      };
      if (editing) {
        updateTransaction(store, editing.id, input);
        if (input.categoryId && input.categoryId !== editing.categoryId) {
          const o = correctionOffer(store, { id: editing.id, merchant: input.merchant.trim(), kind, categoryId: input.categoryId, note: input.note });
          if (o) {
            haptic.success();
            setOfferRule(o.offerRule);
            setOfferOthers(o.others.length > 0 && !!o.othersCategoryId);
            setOffer(o);
            return;
          }
        }
      } else addTransaction(store, input);
      haptic.success();
      if (addAnother) {
        setAmount('');
        setMerchant('');
        setNote('');
        setCategoryId(null);
        setCategoryTouched(false);
        setForMemberId(null);
        setPayBackChoice(null);
        setSavedCount((n) => n + 1);
        openPad();
        formRef.current?.scrollTo({ y: 0, animated: false });
      } else goBack();
    } catch (e) {
      haptic.error();
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const kindText = kind === 'income' ? t.income : kind === 'transfer' ? t.transfer : t.expense;
  const kindFill = kind === 'income' ? p.chartIncome : kind === 'transfer' ? p.chartTransfer : p.chartExpense;
  const inputTheme = { roundness: radius.md };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: editing ? 'Edit transaction' : 'Add transaction' }} />

      <View style={styles.top}>
        <SegmentedControl
          value={kind}
          activeColor={kindFill}
          onValueChange={(v) => {
            setKind(v);
            setCategoryId(null);
            setCategoryTouched(false);
            if (merchant) onMerchant(merchant, v);
          }}
          buttons={[
            { value: 'expense', label: 'Expense', icon: 'arrow-up-right' },
            { value: 'income', label: 'Income', icon: 'arrow-down-left' },
            { value: 'transfer', label: 'Transfer', icon: 'swap-horizontal' },
          ]}
        />
        <Pressable
          feedback="none"
          scaleTo={1}
          onPress={openPad}
          accessibilityLabel={`Amount ${amount || 'zero'} rupees`}
          accessibilityHint={padOpen ? undefined : 'Opens the keypad'}
          style={styles.amountBox}
        >
          <Animated.View style={shakeStyle}>
            <AnimatedAmount text={keypadText(amount)} anchor="left" color={amount ? kindText : p.inkFaint} size={amount.length > 8 ? 44 : 56} />
          </Animated.View>
          {!padOpen ? (
            <View style={styles.padHint}>
              <Icon name="dialpad" size={20} color={p.inkMuted} />
            </View>
          ) : null}
        </Pressable>
        <View style={styles.amountNote}>
          {error ? (
            <Animated.Text entering={FadeIn} style={[type.bodySm, { color: p.danger }]}>
              {error}
            </Animated.Text>
          ) : savedCount ? (
            <Animated.View key={savedCount} entering={ZoomIn.springify().damping(spring.bouncy.damping).stiffness(spring.bouncy.stiffness)} style={styles.saved}>
              <Icon name="check-circle" size={16} color={p.positive} />
              <Text style={[type.bodySm, { color: p.inkMuted }]}>Saved {savedCount}. Add the next one.</Text>
            </Animated.View>
          ) : !editing && !amount ? (
            <Button compact icon="message-text-outline" onPress={() => router.replace('/import/text')}>
              Paste a bank SMS instead
            </Button>
          ) : null}
        </View>
      </View>

      {/* Scrolling or tapping the form hides the keypad. On touch end, so nothing moves under a press. */}
      <ScrollView
        ref={formRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.details}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={closePad}
        onTouchEnd={closePad}
      >
        {kind !== 'transfer' ? (
          <>
            <TextInput
              mode="outlined"
              dense
              theme={inputTheme}
              label={kind === 'income' ? 'From (e.g. employer)' : 'Paid to (shop, app, person)'}
              value={merchant}
              onChangeText={onMerchant}
              onFocus={closePad}
              left={<TextInput.Icon icon="storefront-outline" />}
            />
            {suggestions.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow} keyboardShouldPersistTaps="handled">
                {suggestions.map((s) => (
                  <Chip key={s} compact icon="history" onPress={() => onMerchant(s)}>
                    {s}
                  </Chip>
                ))}
              </ScrollView>
            ) : null}

            <Label>Category</Label>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
              {quickCats.map((c) => {
                const on = c.id === categoryId;
                return (
                  <Pressable
                    key={c.id}
                    feedback="none"
                    onPress={() => pickCategory(c.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={c.name}
                    style={[styles.catTile, { borderColor: on ? kindFill : p.hairline, backgroundColor: on ? p.raised : 'transparent' }]}
                  >
                    <CategoryAvatar icon={c.icon} color={c.color} size={36} />
                    <Text style={[type.bodySm, { color: on ? p.ink : p.inkMuted, fontSize: 12 }]} numberOfLines={1}>
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable onPress={() => setCatSheet(true)} accessibilityLabel={`All ${ordered.length} categories`} style={[styles.catTile, { borderColor: p.hairline }]}>
                <View style={[styles.moreIcon, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
                  <Icon name="dots-grid" size={20} color={p.ink} />
                </View>
                <Text style={[type.bodySm, { color: p.inkMuted, fontSize: 12 }]}>All</Text>
              </Pressable>
            </ScrollView>
          </>
        ) : null}

        <Label>{kind === 'transfer' ? 'From account' : kind === 'income' ? 'Into account' : 'Paid from'}</Label>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {accounts.map((a) => (
            <Chip key={a.id} selected={a.id === accountId} onPress={() => {
                setAccountId(a.id);
                // Paid from an account of theirs that isn't tracked here: they paid.
                if (kind !== 'transfer' && !a.tracked && a.ownerId) setMemberId(a.ownerId);
              }}>
              {a.name}
            </Chip>
          ))}
        </ScrollView>

        {kind === 'transfer' ? (
          <>
            <Label>To account</Label>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {accounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <Chip key={a.id} selected={a.id === toAccountId} onPress={() => setToAccountId(a.id)}>
                    {a.name}
                  </Chip>
                ))}
            </ScrollView>
            {!viaMember ? (
              <Text style={[type.bodySm, { color: p.inkMuted }]}>For credit card bills, ATM withdrawals and moving money between accounts.</Text>
            ) : null}
          </>
        ) : null}

        {members.length > 1 && !viaMember ? (
          <>
            <Label>{kind === 'income' ? 'Received by' : 'Paid by'}</Label>
            <View style={styles.wrapRow}>
              {members.map((m) => (
                <Chip key={m.id} emoji={m.emoji} selected={m.id === memberId} onPress={() => setMemberId(m.id)}>
                  {m.name}
                </Chip>
              ))}
            </View>
          </>
        ) : null}

        {members.length > 1 && kind === 'expense' ? (
          <>
            <Label>For</Label>
            <View style={styles.wrapRow}>
              <Chip icon="account-group-outline" selected={forMemberId === null} onPress={() => setForMemberId(null)}>
                Household
              </Chip>
              {members.map((m) => (
                <Chip key={m.id} emoji={m.emoji} selected={m.id === forMemberId} onPress={() => setForMemberId(m.id)} accessibilityLabel={`For ${m.name}`}>
                  {m.name}
                </Chip>
              ))}
            </View>
          </>
        ) : null}

        {payBack ? <ToggleRow title={payBack.title} description={payBack.description} value={payBack.value} onValueChange={setPayBackChoice} /> : null}

        <Label>Date</Label>
        <View style={[styles.wrapRow, { alignItems: 'center' }]}>
          <Chip selected={date === today()} onPress={() => setDate(today())}>
            Today
          </Chip>
          <Chip selected={date === addDays(today(), -1)} onPress={() => setDate(addDays(today(), -1))}>
            Yesterday
          </Chip>
          <View style={[styles.stepper, { borderColor: p.hairline }]}>
            <IconButton icon="chevron-left" size={18} feedback="select" onPress={() => setDate((d) => addDays(d, -1))} accessibilityLabel="Previous day" />
            <Text style={[type.label, { color: p.ink }]}>{formatDayHeading(date)}</Text>
            <IconButton
              icon="chevron-right"
              size={18}
              feedback="select"
              disabled={date >= today()}
              onPress={() => setDate((d) => (d < today() ? addDays(d, 1) : d))}
              accessibilityLabel="Next day"
            />
          </View>
        </View>

        <TextInput
          mode="outlined"
          dense
          theme={inputTheme}
          label="Note (optional)"
          value={note}
          onChangeText={setNote}
          onFocus={closePad}
          left={<TextInput.Icon icon="note-text-outline" />}
        />

        {editing ? (
          <View style={styles.editRow}>
            <Button
              icon="content-copy"
              onPress={() => {
                duplicateTransaction(store, editing.id);
                haptic.success();
                goBack();
              }}
            >
              Duplicate for today
            </Button>
            <Button
              icon="delete-outline"
              danger
              onPress={() => {
                deleteTransaction(store, editing.id);
                haptic.warning();
                goBack();
              }}
            >
              Delete
            </Button>
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom + space.sm, space.md), borderTopColor: p.hairline, backgroundColor: p.bg }]}>
        {padOpen ? (
          <Animated.View entering={Platform.OS === 'web' ? undefined : fadeIn}>
            <Button compact icon="chevron-down" onPress={closePad} style={styles.done} accessibilityLabel="Done, hide the keypad">
              Done
            </Button>
            <AmountPad value={amount} onChange={(v) => (setError(null), setAmount(v))} onReject={shake} keyHeight={52} />
          </Animated.View>
        ) : null}
        <View style={styles.actions}>
          {!editing ? (
            <Button mode="tonal" onPress={() => save(true)} style={{ flex: 1 }} feedback="none">
              Save & add more
            </Button>
          ) : null}
          <Button mode="contained" icon="check" onPress={() => save(false)} style={{ flex: 1 }} feedback="none">
            Save
          </Button>
        </View>
      </View>

      <CategorySheet
        visible={catSheet}
        onClose={() => setCatSheet(false)}
        categories={ordered}
        recentCount={recent.length}
        selected={categoryId}
        onPick={(id) => {
          pickCategory(id);
          setCatSheet(false);
        }}
      />
      <CorrectionSheet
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

function Label({ children }: { children: string }) {
  const p = useTokens();
  return <Text style={[type.overline, { color: p.inkMuted, textTransform: 'uppercase', marginTop: space.xs }]}>{children}</Text>;
}

function CategorySheet({
  visible,
  onClose,
  categories,
  recentCount,
  selected,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  categories: { id: string; name: string; icon: string; color: string }[];
  recentCount: number;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  const p = useTokens();
  const groups = recentCount ? [{ title: 'Recent', items: categories.slice(0, recentCount) }, { title: 'All categories', items: categories.slice(recentCount) }] : [{ title: '', items: categories }];
  return (
    <Sheet visible={visible} onDismiss={onClose} title="Category">
      {groups.map((g) =>
        g.items.length ? (
          <View key={g.title} style={{ gap: space.sm }}>
            {g.title ? <Text style={[type.overline, { color: p.inkMuted, textTransform: 'uppercase' }]}>{g.title}</Text> : null}
            <View style={styles.grid}>
              {g.items.map((c) => {
                const on = c.id === selected;
                return (
                  <Pressable
                    key={c.id}
                    feedback="none"
                    onPress={() => onPick(c.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={c.name}
                    style={[styles.gridCell, on && { backgroundColor: p.surface, borderColor: p.outline }]}
                  >
                    <CategoryAvatar icon={c.icon} color={c.color} size={44} />
                    <Text style={[type.bodySm, { color: p.ink, textAlign: 'center', fontSize: 12 }]} numberOfLines={2}>
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null,
      )}
    </Sheet>
  );
}

function CorrectionSheet(props: {
  offer: CorrectionOffer | null;
  rule: boolean;
  others: boolean;
  onRule: (v: boolean) => void;
  onOthers: (v: boolean) => void;
  onDone: (apply: boolean) => void;
}) {
  const store = useStore();
  const p = useTokens();
  const { offer } = props;
  const names = useMemo(() => new Map(listCategories(store).map((c) => [c.id, c.name])), [store]);
  const to = offer ? (names.get(offer.categoryId) ?? 'this category') : '';
  const n = offer?.others.length ?? 0;
  const from = offer?.othersCategoryId ? names.get(offer.othersCategoryId) : null;
  return (
    <Sheet
      visible={!!offer}
      onDismiss={() => props.onDone(false)}
      title={offer ? `${offer.merchant} → ${to}` : ''}
      subtitle="Saved. Want to teach the app?"
      footer={
        <>
          <Button onPress={() => props.onDone(false)}>Just this one</Button>
          <Button mode="contained" disabled={!props.rule && !props.others} onPress={() => props.onDone(true)}>
            Apply
          </Button>
        </>
      }
    >
      {offer?.offerRule ? (
        <ListRow
          title={`Use ${to} for ${offer.merchant} from now on`}
          right={<Toggle value={props.rule} onValueChange={props.onRule} accessibilityLabel="Create a rule" />}
        />
      ) : null}
      {offer && n ? (
        <ListRow
          title={`Also change ${n} other ${offer.merchant} ${n === 1 ? 'transaction' : 'transactions'}`}
          description={from ? `From ${from}` : offer.others.every((o) => !o.categoryId) ? 'Without a category' : undefined}
          right={<Toggle value={props.others} onValueChange={props.onOthers} accessibilityLabel="Change the others" />}
        />
      ) : null}
      <Text style={[type.bodySm, { color: p.inkMuted }]}>Rules are listed under More → Category rules, where you can change or remove them.</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 20, paddingTop: space.md, gap: space.sm, width: '100%', maxWidth: 640, alignSelf: 'center' },
  amountBox: { alignItems: 'center', justifyContent: 'center', minHeight: 84, paddingTop: space.sm },
  padHint: { position: 'absolute', right: space.sm, top: 0, bottom: 0, justifyContent: 'center' },
  amountNote: { alignItems: 'center', justifyContent: 'center', minHeight: 36 },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  details: { paddingHorizontal: 20, paddingBottom: space.xxl, gap: space.md, width: '100%', maxWidth: 640, alignSelf: 'center' },
  chipRow: { gap: space.sm, paddingRight: space.lg },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  catRow: { gap: space.sm, paddingRight: space.lg },
  catTile: { width: 76, alignItems: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 1.5 },
  moreIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 2, height: 40 },
  editRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.sm },
  bottom: { paddingHorizontal: 20, paddingTop: space.md, gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, width: '100%', maxWidth: 640, alignSelf: 'center' },
  done: { height: 32, alignSelf: 'flex-end', marginTop: -space.xs, marginBottom: space.xs },
  actions: { flexDirection: 'row', gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  gridCell: { width: '25%', alignItems: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 2, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent' },
});
