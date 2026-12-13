import * as Clipboard from 'expo-clipboard';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Checkbox, Chip, Dialog, HelperText, Portal, SegmentedButtons, Snackbar, Text, TextInput, useTheme } from 'react-native-paper';

import type { TxKind } from '@/db/schema';
import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { SKIP_LABELS } from '@/import/sms';
import { listAccounts, listCategories } from '@/repos/setup';
import { previewText, saveCaptured, withAccount, type CaptureItem, type CapturePreview } from '@/repos/sms-capture';
import { Card, Icon, Money, muted, useTone } from '@/ui/components';
import { useStore } from '@/ui/data';

/**
 * Add from text: paste bank, card or UPI messages (or open the app with
 * familymoney://import/text?text=...) and add them after a quick review.
 */
export default function AddFromText() {
  const store = useStore();
  const theme = useTheme();
  const params = useLocalSearchParams<{ text?: string }>();
  const initial = typeof params.text === 'string' ? params.text : '';
  const [text, setText] = useState(initial);
  const [preview, setPreview] = useState<CapturePreview>(() => previewText(store, initial));
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { items, skipped } = preview;
  const accounts = useMemo(() => new Map(listAccounts(store).map((a) => [a.id, a])), [store]);
  const selected = items.filter((i) => i.include);
  const needAccount = selected.filter((i) => !i.accountId).length;

  function onText(v: string) {
    setText(v);
    setError(null);
    setPreview(previewText(store, v));
  }

  async function paste() {
    try {
      const clip = (await Clipboard.getStringAsync()).trim();
      if (!clip) return setError('The clipboard is empty. Copy a message from your SMS app first.');
      onText(text.trim() ? `${text.trim()}\n\n${clip}` : clip);
    } catch {
      setError('Could not read the clipboard. Long-press the box and choose Paste.');
    }
  }

  function save() {
    try {
      const n = saveCaptured(store, items);
      setMessage(`Added ${n} transaction${n === 1 ? '' : 's'}`);
      onText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const setItems = (next: CaptureItem[]) => setPreview((p) => ({ ...p, items: next }));
  const current = editing ? items.find((i) => i.id === editing) : undefined;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Add from SMS' }} />
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: 120 }]} keyboardShouldPersistTaps="handled">
        <Text variant="bodyMedium" style={muted(theme)}>
          Copy a bank, card or UPI message from your SMS app and paste it here. You can paste several at once with a blank line between
          them. Nothing is added until you check and confirm.
        </Text>
        <TextInput
          mode="outlined"
          label="Bank messages"
          value={text}
          onChangeText={onText}
          multiline
          style={styles.input}
          placeholder={'e.g. Sent Rs.450.00 From HDFC Bank A/C *1234 To SWIGGY On 05/12/26 Ref 634512345678'}
          accessibilityLabel="Bank messages"
        />
        <View style={styles.row}>
          <Button mode="contained-tonal" icon="content-paste" onPress={paste}>
            Paste
          </Button>
          {text ? (
            <Button icon="close" onPress={() => onText('')}>
              Clear
            </Button>
          ) : null}
        </View>
        {error ? (
          <HelperText type="error" visible>
            {error}
          </HelperText>
        ) : null}

        {text.trim() && !items.length && !skipped.length ? (
          <Text variant="bodySmall" style={muted(theme)}>
            No bank message found yet. It needs an amount (Rs, INR or ₹) and words like debited, spent, sent or credited.
          </Text>
        ) : null}

        {items.length ? (
          <>
            <Text variant="titleSmall" style={styles.heading}>
              {`Found ${items.length} transaction${items.length === 1 ? '' : 's'}`}
            </Text>
            <Text variant="bodySmall" style={muted(theme)}>
              Tap one to change its account, category or payee. The account you pick is remembered for that card or account number.
            </Text>
            {items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                accountName={item.accountId ? accounts.get(item.accountId)?.name ?? '' : ''}
                counterName={item.counterAccountId ? accounts.get(item.counterAccountId)?.name ?? '' : ''}
                onToggle={() => setItems(items.map((i) => (i.id === item.id ? { ...i, include: !i.include } : i)))}
                onPress={() => item.status !== 'added' && setEditing(item.id)}
              />
            ))}
          </>
        ) : null}

        {skipped.length ? (
          <Card style={{ gap: 6 }}>
            <Text variant="titleSmall" style={{ fontWeight: '700' }}>
              {`Skipped ${skipped.length} message${skipped.length === 1 ? '' : 's'}`}
            </Text>
            {skipped.map((s, i) => (
              <View key={i} style={{ gap: 2 }}>
                <Text variant="bodySmall" style={{ fontWeight: '600' }}>
                  {SKIP_LABELS[s.reason]}
                </Text>
                <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
                  {s.text}
                </Text>
              </View>
            ))}
          </Card>
        ) : null}
      </ScrollView>

      {items.length ? (
        <View style={[styles.bottomBar, { backgroundColor: theme.colors.background, borderColor: theme.colors.outlineVariant }]}>
          {needAccount ? (
            <Text variant="bodySmall" style={{ color: theme.colors.error, textAlign: 'center' }}>
              {`Pick the account for ${needAccount} message${needAccount === 1 ? '' : 's'} (tap it)`}
            </Text>
          ) : null}
          <Button mode="contained" onPress={save} disabled={!selected.length || needAccount > 0} contentStyle={styles.btn}>
            {selected.length ? `Add ${selected.length} transaction${selected.length === 1 ? '' : 's'}` : 'Nothing selected'}
          </Button>
        </View>
      ) : null}

      {current ? (
        <EditDialog
          item={current}
          onDismiss={() => setEditing(null)}
          onSave={(accountId, patch) => {
            const base = accountId !== current.accountId ? withAccount(store, items, current.id, accountId) : items;
            setItems(base.map((i) => (i.id === current.id ? { ...i, ...patch, include: true } : i)));
            setEditing(null);
          }}
        />
      ) : null}

      <Snackbar
        visible={!!message}
        onDismiss={() => setMessage(null)}
        duration={4000}
        action={{ label: 'See them', onPress: () => router.replace('/transactions') }}
      >
        {message ?? ''}
      </Snackbar>
    </KeyboardAvoidingView>
  );
}

function ItemRow(props: { item: CaptureItem; accountName: string; counterName: string; onToggle: () => void; onPress: () => void }) {
  const { item } = props;
  const store = useStore();
  const theme = useTheme();
  const tone = useTone();
  const cat = useMemo(() => (item.categoryId ? listCategories(store).find((c) => c.id === item.categoryId) : undefined), [store, item.categoryId]);
  const out = item.message.direction === 'debit';
  const what =
    item.status === 'added'
      ? 'Added before'
      : item.kind === 'transfer'
        ? `Transfer ${out ? 'to' : 'from'} ${props.counterName || '…'}`
        : (cat?.name ?? 'Uncategorized');

  return (
    <Pressable
      onPress={props.onPress}
      style={[styles.item, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant, opacity: item.include ? 1 : 0.6 }]}
      accessibilityRole="button"
    >
      <Checkbox.Android status={item.include ? 'checked' : 'unchecked'} disabled={item.status === 'added'} onPress={props.onToggle} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
          {item.merchant || (out ? 'Money out' : 'Money in')}
        </Text>
        <View style={[styles.row, { gap: 6 }]}>
          {cat && item.kind !== 'transfer' ? <Icon name={cat.icon} size={14} color={cat.color} /> : null}
          <Text
            variant="bodySmall"
            style={[item.kind !== 'transfer' && !item.categoryId && item.status !== 'added' ? { color: tone.expense } : muted(theme), { flexShrink: 1 }]}
            numberOfLines={1}
          >
            {`${formatDate(item.date, false)} · ${what}`}
          </Text>
        </View>
        {item.accountId ? (
          <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
            {`${props.accountName}${item.accountSure ? '' : ' (guessed)'}`}
          </Text>
        ) : (
          <Text variant="bodySmall" style={{ color: theme.colors.error }} numberOfLines={1}>
            {`Pick the account${item.message.last4 ? ` for ··${item.message.last4}` : ''}`}
          </Text>
        )}
        {item.status === 'duplicate' && item.duplicateOf ? (
          <Text variant="bodySmall" style={{ color: tone.transfer }} numberOfLines={1}>
            {`Already added: ${item.duplicateOf.merchant ?? 'transaction'} on ${formatDate(item.duplicateOf.date, false)}`}
          </Text>
        ) : null}
      </View>
      <Money
        value={item.message.amount}
        kind={item.kind === 'transfer' ? 'transfer' : out ? 'expense' : 'income'}
        signed={item.kind !== 'transfer'}
        variant="bodyLarge"
        style={{ fontWeight: '600' }}
      />
    </Pressable>
  );
}

function EditDialog(props: {
  item: CaptureItem;
  onDismiss: () => void;
  onSave: (accountId: string, patch: Pick<CaptureItem, 'kind' | 'categoryId' | 'counterAccountId' | 'merchant'>) => void;
}) {
  const { item } = props;
  const store = useStore();
  const theme = useTheme();
  const out = item.message.direction === 'debit';
  const natural: TxKind = out ? 'expense' : 'income';
  const [accountId, setAccountId] = useState<string | null>(item.accountId);
  const [kind, setKind] = useState<TxKind>(item.kind);
  const [categoryId, setCategoryId] = useState<string | null>(item.categoryId);
  const [counter, setCounter] = useState<string | null>(item.counterAccountId);
  const [merchant, setMerchant] = useState(item.merchant);
  const accounts = useMemo(() => listAccounts(store).filter((a) => a.type !== 'investment'), [store]);
  const categories = useMemo(() => listCategories(store, natural === 'income' ? 'income' : 'expense'), [store, natural]);

  function pickAccount(id: string) {
    setAccountId(id);
    // Suggestions for the new account (a card payment becomes a transfer, and so on).
    const s = withAccount(store, [item], item.id, id)[0];
    setKind(s.kind);
    setCounter(s.counterAccountId);
    if (s.kind !== 'transfer' && (!categoryId || kind === 'transfer')) setCategoryId(s.categoryId);
  }

  const save = () => {
    if (!accountId) return;
    props.onSave(accountId, {
      kind,
      categoryId: kind === 'transfer' ? null : categoryId,
      counterAccountId: kind === 'transfer' ? counter : null,
      merchant: merchant.trim(),
    });
  };

  return (
    <Portal>
      <Dialog visible onDismiss={props.onDismiss} style={styles.dialog}>
        <Dialog.Title numberOfLines={1}>{`${out ? '−' : '+'}${formatINR(item.message.amount)} · ${formatDate(item.date, false)}`}</Dialog.Title>
        <Dialog.ScrollArea style={{ maxHeight: 520, paddingHorizontal: 16 }}>
          <ScrollView contentContainerStyle={{ gap: 10, paddingVertical: 12 }} keyboardShouldPersistTaps="handled">
            <Text variant="bodySmall" style={muted(theme)} selectable>
              {item.message.text}
            </Text>
            <Text variant="labelLarge">{`${out ? 'Paid from' : 'Into'}${item.message.last4 ? ` (··${item.message.last4})` : ''}`}</Text>
            <View style={styles.chips}>
              {accounts.map((a) => (
                <Chip key={a.id} selected={accountId === a.id} showSelectedCheck onPress={() => pickAccount(a.id)}>
                  {a.name}
                </Chip>
              ))}
            </View>
            <TextInput mode="outlined" dense label={out ? 'Paid to' : 'From'} value={merchant} onChangeText={setMerchant} />
            <SegmentedButtons
              value={kind}
              onValueChange={(v) => setKind(v as TxKind)}
              buttons={[
                { value: natural, label: natural === 'expense' ? 'Expense' : 'Income' },
                { value: 'transfer', label: 'Transfer' },
              ]}
            />
            {kind === 'transfer' ? (
              <>
                <Text variant="labelLarge">{out ? 'Money went to' : 'Money came from'}</Text>
                <View style={styles.chips}>
                  {accounts
                    .filter((a) => a.id !== accountId)
                    .map((a) => (
                      <Chip key={a.id} selected={counter === a.id} showSelectedCheck onPress={() => setCounter(a.id)}>
                        {a.name}
                      </Chip>
                    ))}
                </View>
                <HelperText type="info" style={styles.helper}>
                  Use transfers for card bill payments, ATM cash and moving money between your own accounts. They don’t count as spending.
                </HelperText>
              </>
            ) : (
              <>
                <Text variant="labelLarge">Category</Text>
                <View style={styles.chips}>
                  {categories.map((c) => (
                    <Chip key={c.id} icon={c.icon} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} compact>
                      {c.name}
                    </Chip>
                  ))}
                </View>
              </>
            )}
          </ScrollView>
        </Dialog.ScrollArea>
        <Dialog.Actions>
          <Button onPress={props.onDismiss}>Cancel</Button>
          <Button onPress={save} disabled={!accountId || (kind === 'transfer' && !counter)}>
            Done
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { minHeight: 140, maxHeight: 280 },
  heading: { fontWeight: '700', marginTop: 8 },
  btn: { paddingVertical: 6 },
  helper: { paddingHorizontal: 0, marginTop: -6 },
  dialog: { maxWidth: 560, alignSelf: 'center', width: '92%' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, paddingRight: 14, paddingLeft: 4 },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 6, padding: 12, paddingBottom: 20, borderTopWidth: StyleSheet.hairlineWidth },
});
