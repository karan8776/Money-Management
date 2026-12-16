import * as Clipboard from 'expo-clipboard';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SKIP_LABELS } from '@/import/sms';
import { listAccounts } from '@/repos/setup';
import { applyAiPicks, previewText, saveCaptured, withAccount, type CaptureItem, type CapturePreview } from '@/repos/sms-capture';
import { AiFixCard } from '@/ui/ai-review';
import { CaptureEditDialog, CaptureItemRow } from '@/ui/capture-review';
import { useStore } from '@/ui/data';
import { Button, Callout, Field, Hint, ListGroup, ListRow, Section } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { useToast } from '@/ui/toast';
import { layout, space, type } from '@/ui/tokens';

/**
 * Add from text: paste bank, card or UPI messages (or open the app with
 * familymoney://import/text?text=...) and add them after a quick review.
 */
export default function AddFromText() {
  const store = useStore();
  const p = useTokens();
  const params = useLocalSearchParams<{ text?: string }>();
  const initial = typeof params.text === 'string' ? params.text : '';
  const [text, setText] = useState(initial);
  const [preview, setPreview] = useState<CapturePreview>(() => previewText(store, initial));
  const [editing, setEditing] = useState<string | null>(null);
  const { show, toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [beforeAi, setBeforeAi] = useState<CaptureItem[] | null>(null);

  const { items, skipped } = preview;
  // The latest list, for the AI's suggestions arriving after a long request.
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);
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
      show(`Added ${n} transaction${n === 1 ? '' : 's'}`, { label: 'See them', onPress: () => router.replace('/transactions') });
      onText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const setItems = (next: CaptureItem[]) => setPreview((p) => ({ ...p, items: next }));
  const current = editing ? items.find((i) => i.id === editing) : undefined;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Add from SMS' }} />
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: items.length ? 140 : 48 }]} keyboardShouldPersistTaps="handled">
        <Section footnote="Paste several at once with a blank line between them. Nothing is added until you check and confirm.">
          <Field
            label="Bank, card or UPI messages"
            value={text}
            onChangeText={onText}
            multiline
            style={styles.input}
            placeholder={'e.g. Sent Rs.450.00 From HDFC Bank A/C *1234 To SWIGGY On 05/12/26 Ref 634512345678'}
            accessibilityLabel="Bank messages"
          />
          <View style={styles.row}>
            <Button mode="contained" icon="content-paste" onPress={paste} style={styles.grow}>
              Paste from clipboard
            </Button>
            {text ? (
              <Button mode="tonal" icon="close" onPress={() => onText('')}>
                Clear
              </Button>
            ) : null}
          </View>
          <Hint error>{error}</Hint>
        </Section>

        {text.trim() && !items.length && !skipped.length ? (
          <Callout
            icon="message-question-outline"
            title="No bank message found yet"
            body="It needs an amount (Rs, INR or ₹) and words like debited, spent, sent or credited."
          />
        ) : null}

        {items.length ? (
          <View style={{ gap: space.md }}>
            <View style={{ gap: 2, marginHorizontal: space.xs }}>
              <Text style={[type.overline, { color: p.inkMuted }]} accessibilityRole="header">
                {`FOUND ${items.length} TRANSACTION${items.length === 1 ? '' : 'S'}`}
              </Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>
                Tap one to change its account, category or payee. The account you pick is remembered for that card or account number.
              </Text>
            </View>
            <AiFixCard
              items={items}
              onPicks={(asked, picks) => {
                setBeforeAi(latest.current);
                setItems(applyAiPicks(store, latest.current, asked, picks));
              }}
              onUndo={() => {
                if (beforeAi) setItems(beforeAi);
                setBeforeAi(null);
              }}
            />
            {items.map((item) => (
              <CaptureItemRow
                key={item.id}
                item={item}
                accountName={item.accountId ? (accounts.get(item.accountId)?.name ?? '') : ''}
                counterName={item.counterAccountId ? (accounts.get(item.counterAccountId)?.name ?? '') : ''}
                onToggle={() => setItems(items.map((i) => (i.id === item.id ? { ...i, include: !i.include } : i)))}
                onPress={() => item.status !== 'added' && setEditing(item.id)}
              />
            ))}
          </View>
        ) : null}

        {skipped.length ? (
          <ListGroup title={`Skipped ${skipped.length} message${skipped.length === 1 ? '' : 's'}`}>
            {skipped.map((x, i) => (
              <ListRow key={i} icon="message-minus-outline" title={SKIP_LABELS[x.reason]} description={x.text} />
            ))}
          </ListGroup>
        ) : null}
      </ScrollView>

      {items.length ? (
        <View style={[styles.bottomBar, { backgroundColor: p.bg, borderColor: p.hairline }]}>
          {needAccount ? (
            <Hint error style={{ alignSelf: 'center' }}>{`Pick the account for ${needAccount} message${needAccount === 1 ? '' : 's'} (tap it)`}</Hint>
          ) : null}
          <Button mode="contained" icon="check" onPress={save} disabled={!selected.length || needAccount > 0} style={styles.stretch}>
            {selected.length ? `Add ${selected.length} transaction${selected.length === 1 ? '' : 's'}` : 'Nothing selected'}
          </Button>
        </View>
      ) : null}

      {current ? (
        <CaptureEditDialog
          item={current}
          onDismiss={() => setEditing(null)}
          onSave={(accountId, patch) => {
            // A new account, or a guessed one confirmed: other messages with the same card digits get it too.
            const reassign = accountId !== current.accountId || !current.accountSure;
            const base = reassign ? withAccount(store, items, current.id, accountId) : items;
            setItems(base.map((i) => (i.id === current.id ? { ...i, ...patch, include: true } : i)));
            setEditing(null);
          }}
        />
      ) : null}

      {toast}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.xxl, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flexGrow: 1, alignSelf: 'auto' },
  stretch: { alignSelf: 'stretch' },
  input: { minHeight: 140, maxHeight: 280 },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space.sm,
    paddingHorizontal: layout.screenMargin,
    paddingTop: space.md,
    paddingBottom: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
