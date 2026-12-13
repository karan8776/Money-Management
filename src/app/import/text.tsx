import * as Clipboard from 'expo-clipboard';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, HelperText, Snackbar, Text, TextInput, useTheme } from 'react-native-paper';

import { SKIP_LABELS } from '@/import/sms';
import { listAccounts } from '@/repos/setup';
import { applyAiPicks, previewText, saveCaptured, withAccount, type CaptureItem, type CapturePreview } from '@/repos/sms-capture';
import { AiFixCard } from '@/ui/ai-review';
import { CaptureEditDialog, CaptureItemRow } from '@/ui/capture-review';
import { Card, muted } from '@/ui/components';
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

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 10, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { minHeight: 140, maxHeight: 280 },
  heading: { fontWeight: '700', marginTop: 8 },
  btn: { paddingVertical: 6 },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 6, padding: 12, paddingBottom: 20, borderTopWidth: StyleSheet.hairlineWidth },
});
