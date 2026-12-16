import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { TxKind } from '@/db/schema';
import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { listAccounts, listCategories } from '@/repos/setup';
import { withAccount, type CaptureEdit, type CaptureItem } from '@/repos/sms-capture';
import { Icon, Money } from '@/ui/components';
import { useHideAmounts, useStore } from '@/ui/data';
import { Button, Checkbox, Chip, Choices, Field, Hint, Pressable, SegmentedControl, Sheet } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { categoryTint, radius, space, type } from '@/ui/tokens';

/** What else an edit in the review changed: other messages with the same digits or from the same payee. */
export function alsoSetNote(r: { sameAccount: number; samePayee: number }, item: CaptureItem): string | null {
  const n = (k: number) => `${k} other message${k === 1 ? '' : 's'}`;
  const parts = [
    r.sameAccount ? `account for ${n(r.sameAccount)}${item.message.last4 ? ` from ··${item.message.last4}` : ''}` : '',
    r.samePayee ? `${n(r.samePayee)} from this payee` : '',
  ].filter(Boolean);
  return parts.length ? `Also set: ${parts.join(' · ')}` : null;
}

/**
 * A bank message's transaction in a review list (Add from SMS, Bank SMS inbox): the tick and the
 * body are separate press targets, so a row never nests one button in another.
 */
export function CaptureItemRow(props: { item: CaptureItem; accountName: string; counterName: string; onToggle: () => void; onPress: () => void }) {
  const { item } = props;
  const store = useStore();
  const p = useTokens();
  const cat = useMemo(() => (item.categoryId ? listCategories(store).find((c) => c.id === item.categoryId) : undefined), [store, item.categoryId]);
  const out = item.message.direction === 'debit';
  const what =
    item.status === 'added'
      ? 'Added before'
      : item.kind === 'transfer'
        ? `Transfer ${out ? 'to' : 'from'} ${props.counterName || '…'}`
        : (cat?.name ?? 'Uncategorized');

  const added = item.status === 'added';
  return (
    <View style={[styles.item, { backgroundColor: p.surface, borderColor: p.hairline, opacity: item.include ? 1 : 0.6 }]}>
      <Pressable
        onPress={props.onToggle}
        disabled={added}
        feedback="select"
        scaleTo={0.9}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.include, disabled: added }}
        accessibilityLabel={`Include ${item.merchant || (out ? 'money out' : 'money in')}`}
        style={styles.tick}
      >
        <Checkbox status={item.include ? 'checked' : 'unchecked'} />
      </Pressable>
      <Pressable onPress={props.onPress} disabled={added} scaleTo={0.985} style={styles.body} accessibilityHint="Change account, category or payee">
        <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]} numberOfLines={1}>
            {item.merchant || (out ? 'Money out' : 'Money in')}
          </Text>
          <View style={[styles.row, { gap: 6 }]}>
            {cat && item.kind !== 'transfer' ? <Icon name={cat.icon} size={14} color={categoryTint(cat.color, p.mode).fg} /> : null}
            <Text
              style={[type.bodySm, { color: item.kind !== 'transfer' && !item.categoryId && !added ? p.warning : p.inkMuted, flexShrink: 1 }]}
              numberOfLines={1}
            >
              {`${formatDate(item.date, false)} · ${what}`}
            </Text>
          </View>
          {item.accountId ? (
            <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
              {`${props.accountName}${item.accountSure ? '' : item.ai ? ' (AI)' : ' (guessed)'}`}
            </Text>
          ) : (
            <View style={[styles.row, { gap: 4 }]}>
              <Icon name="alert-circle-outline" size={14} color={p.danger} />
              <Text style={[type.bodySm, { color: p.danger, flexShrink: 1 }]} numberOfLines={1}>
                {`Pick the account${item.message.last4 ? ` for ··${item.message.last4}` : ''}`}
              </Text>
            </View>
          )}
          {item.ai?.skipped || item.ai?.note ? (
            <View style={[styles.row, { gap: 4 }]}>
              <Icon name="robot-outline" size={14} color={p.mode === 'dark' ? p.lime : p.link} />
              <Text style={[type.bodySm, { color: p.inkMuted, flexShrink: 1 }]} numberOfLines={2}>
                {[item.ai.skipped ? 'Not a completed payment, unticked' : null, item.ai.note].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ) : null}
          {item.status === 'duplicate' && item.duplicateOf ? (
            <Text style={[type.bodySm, { color: p.transfer }]} numberOfLines={1}>
              {`Already added: ${item.duplicateOf.merchant ?? 'transaction'} on ${formatDate(item.duplicateOf.date, false)}`}
            </Text>
          ) : null}
        </View>
        <Money
          value={item.message.amount}
          kind={item.kind === 'transfer' ? 'transfer' : out ? 'expense' : 'income'}
          signed={item.kind !== 'transfer'}
          style={type.amount}
        />
      </Pressable>
    </View>
  );
}

export function CaptureEditDialog(props: { item: CaptureItem; onDismiss: () => void; onSave: (accountId: string, patch: CaptureEdit) => void }) {
  const { item } = props;
  const store = useStore();
  const p = useTokens();
  const hidden = useHideAmounts();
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
    <Sheet
      visible
      onDismiss={props.onDismiss}
      title={`${out ? '−' : '+'}${hidden ? '₹ ••••' : formatINR(item.message.amount)}`}
      subtitle={formatDate(item.date, false)}
      footer={
        <>
          <Button onPress={props.onDismiss}>Cancel</Button>
          <Button mode="contained" icon="check" onPress={save} disabled={!accountId || (kind === 'transfer' && !counter)}>
            Done
          </Button>
        </>
      }
    >
      <View style={[styles.sms, { backgroundColor: p.mode === 'dark' ? p.surface : p.sunken }]}>
        <Icon name="message-text-outline" size={16} color={p.inkMuted} />
        <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]} selectable>
          {item.message.text}
        </Text>
      </View>
      <Choices label={`${out ? 'Paid from' : 'Into'}${item.message.last4 ? ` (··${item.message.last4})` : ''}`}>
        {accounts.map((a) => (
          <Chip key={a.id} selected={accountId === a.id} icon="bank-outline" onPress={() => pickAccount(a.id)}>
            {a.name}
          </Chip>
        ))}
      </Choices>
      <Field dense label={out ? 'Paid to' : 'From'} value={merchant} onChangeText={setMerchant} style={{ backgroundColor: p.raised }} />
      <SegmentedControl
        value={kind}
        onValueChange={setKind}
        buttons={[
          { value: natural, label: natural === 'expense' ? 'Expense' : 'Income' },
          { value: 'transfer', label: 'Transfer' },
        ]}
      />
      {kind === 'transfer' ? (
        <>
          <Choices label={out ? 'Money went to' : 'Money came from'}>
            {accounts
              .filter((a) => a.id !== accountId)
              .map((a) => (
                <Chip key={a.id} selected={counter === a.id} icon="bank-outline" onPress={() => setCounter(a.id)}>
                  {a.name}
                </Chip>
              ))}
          </Choices>
          <Hint>Use transfers for card bill payments, ATM cash and moving money between your own accounts. They don’t count as spending.</Hint>
        </>
      ) : (
        <Choices label="Category">
          {categories.map((c) => (
            <Chip key={c.id} icon={c.icon} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} compact>
              {c.name}
            </Chip>
          ))}
        </Choices>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sms: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
  item: { flexDirection: 'row', alignItems: 'stretch', borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  tick: { justifyContent: 'center', paddingLeft: space.lg, paddingRight: space.sm },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingRight: space.lg,
    paddingLeft: space.xs,
  },
});
