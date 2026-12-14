import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Checkbox, Chip, Dialog, HelperText, Portal, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import type { TxKind } from '@/db/schema';
import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { listAccounts, listCategories } from '@/repos/setup';
import { withAccount, type CaptureEdit, type CaptureItem } from '@/repos/sms-capture';
import { Icon, Money, muted, useTone } from '@/ui/components';
import { useStore } from '@/ui/data';

/** What else an edit in the review changed: other messages with the same digits or from the same payee. */
export function alsoSetNote(r: { sameAccount: number; samePayee: number }, item: CaptureItem): string | null {
  const n = (k: number) => `${k} other message${k === 1 ? '' : 's'}`;
  const parts = [
    r.sameAccount ? `account for ${n(r.sameAccount)}${item.message.last4 ? ` from ··${item.message.last4}` : ''}` : '',
    r.samePayee ? `${n(r.samePayee)} from this payee` : '',
  ].filter(Boolean);
  return parts.length ? `Also set: ${parts.join(' · ')}` : null;
}

/** A bank message's transaction in a review list (Add from SMS, Bank SMS inbox). */
export function CaptureItemRow(props: { item: CaptureItem; accountName: string; counterName: string; onToggle: () => void; onPress: () => void }) {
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
            {`${props.accountName}${item.accountSure ? '' : item.ai ? ' (AI)' : ' (guessed)'}`}
          </Text>
        ) : (
          <Text variant="bodySmall" style={{ color: theme.colors.error }} numberOfLines={1}>
            {`Pick the account${item.message.last4 ? ` for ··${item.message.last4}` : ''}`}
          </Text>
        )}
        {item.ai?.skipped || item.ai?.note ? (
          <View style={[styles.row, { gap: 4 }]}>
            <Icon name="robot-outline" size={14} color={theme.colors.primary} />
            <Text variant="bodySmall" style={[muted(theme), { flexShrink: 1 }]} numberOfLines={2}>
              {[item.ai.skipped ? 'Not a completed payment, unticked' : null, item.ai.note].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ) : null}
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

export function CaptureEditDialog(props: {
  item: CaptureItem;
  onDismiss: () => void;
  onSave: (accountId: string, patch: CaptureEdit) => void;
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  helper: { paddingHorizontal: 0, marginTop: -6 },
  dialog: { maxWidth: 560, alignSelf: 'center', width: '92%' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, paddingRight: 14, paddingLeft: 4 },
});
