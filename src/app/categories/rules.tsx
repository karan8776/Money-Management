import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Checkbox, Chip, Dialog, HelperText, Portal, SegmentedButtons, Text, TextInput, useTheme } from 'react-native-paper';

import { merchantKey, normalizeText, type CategoryRule, type CatKind, type RuleType, type SuggestionSource } from '@/domain/categorizer';
import {
  applyFillSuggestions,
  deleteRule,
  listRules,
  recategorize,
  saveRule,
  transactionsForRule,
  uncategorizedSuggestions,
  type FillSuggestion,
} from '@/repos/categorize';
import { listCategories } from '@/repos/setup';
import { Card, CategoryAvatar, EmptyState, muted } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';

const SOURCE: Record<SuggestionSource, string> = {
  rule: 'your rule',
  keyword: 'your rule',
  history: 'what you chose before',
  similar: 'similar payees',
  common: 'well-known merchant',
};

interface Draft {
  /** The rule being edited. */
  id?: string;
  type: RuleType;
  text: string;
  kind: CatKind;
  categoryId: string | null;
  private: boolean;
  applyToPast: boolean;
}

export default function CategoryRules() {
  const store = useStore();
  const theme = useTheme();
  const rules = useQuery(listRules);
  const fill = useQuery(uncategorizedSuggestions);
  const categories = useQuery((s) => listCategories(s));
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Fill-in picks: unsure guesses start unticked.
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const isPicked = (f: FillSuggestion) => (f.sure ? !unticked.has(f.key) : ticked.has(f.key));
  const toggle = (f: FillSuggestion) => {
    const flip = (set: Set<string>) => {
      const next = new Set(set);
      if (next.has(f.key)) next.delete(f.key);
      else next.add(f.key);
      return next;
    };
    if (f.sure) setUnticked(flip);
    else setTicked(flip);
  };
  const picked = fill.suggestions.filter(isPicked);
  const pickedCount = picked.reduce((n, f) => n + f.ids.length, 0);
  const [filled, setFilled] = useState<number | null>(null);

  const open = (r?: CategoryRule) => {
    setError(null);
    setDraft(
      r
        ? { id: r.id, type: r.type, text: r.label, kind: r.kind, categoryId: r.categoryId, private: r.private, applyToPast: false }
        : { type: 'keyword', text: '', kind: 'expense', categoryId: null, private: false, applyToPast: true },
    );
  };

  const match = draft ? (draft.type === 'merchant' ? merchantKey(draft.text) : normalizeText(draft.text)) : '';
  const pastMatches = useQuery(
    (s) => (draft && draft.categoryId && match.length >= 2 ? transactionsForRule(s, { type: draft.type, match, kind: draft.kind, categoryId: draft.categoryId }) : []),
    [draft?.type, match, draft?.kind, draft?.categoryId],
  );

  function save() {
    if (!draft) return;
    if (!draft.categoryId) return setError('Pick a category.');
    if (match.length < 2) return setError(draft.type === 'merchant' ? 'Enter the payee’s name.' : 'Enter a word or two to look for.');
    store.batch(() => {
      const id = saveRule(store, { type: draft.type, text: draft.text, kind: draft.kind, categoryId: draft.categoryId!, private: draft.private });
      if (draft.id && id !== draft.id) deleteRule(store, draft.id);
      if (draft.applyToPast && pastMatches.length) recategorize(store, pastMatches.map((t) => t.id), draft.categoryId!);
    });
    setDraft(null);
  }

  const kindCats = categories.filter((c) => c.kind === (draft?.kind ?? 'expense'));

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Category rules' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <Text variant="bodyMedium" style={muted(theme)}>
          New transactions get a category from your rules first, then from what you chose for that payee before (recent choices count
          most), then from payees with similar names, then from well-known Indian merchants. All of it is worked out on this phone.
        </Text>

        <Text variant="titleMedium" style={styles.heading}>
          Missing categories
        </Text>
        <Card padded={false}>
          {fill.total === 0 ? (
            <Text variant="bodyMedium" style={[muted(theme), styles.pad]}>
              {filled ? `Done: ${filled} filled in. Every transaction has a category now.` : 'Every transaction has a category.'}
            </Text>
          ) : (
            <>
              <Text variant="bodyMedium" style={styles.pad}>
                {`${fill.total} ${fill.total === 1 ? 'transaction has' : 'transactions have'} no category. `}
                {fill.suggestions.length
                  ? 'Tick the suggestions to use; unsure guesses start unticked.'
                  : 'There’s nothing to suggest for them yet: categorize a few by hand and the app learns.'}
              </Text>
              {fill.suggestions.map((f) => {
                const c = byId.get(f.categoryId);
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => toggle(f)}
                    style={[styles.row, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
                  >
                    <Checkbox status={isPicked(f) ? 'checked' : 'unchecked'} onPress={() => toggle(f)} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyLarge" numberOfLines={1}>
                        {f.merchant}
                        {f.ids.length > 1 ? ` ×${f.ids.length}` : ''}
                        {f.kind === 'income' ? ' (income)' : ''}
                      </Text>
                      <Text variant="bodySmall" style={muted(theme)}>
                        {`${c?.name ?? 'Category'} · from ${SOURCE[f.source]}${f.sure ? '' : ', a guess'}`}
                      </Text>
                    </View>
                    {c ? <CategoryAvatar icon={c.icon} color={c.color} size={32} /> : null}
                  </Pressable>
                );
              })}
              {fill.suggestions.length ? (
                <View style={styles.pad}>
                  <Button
                    mode="contained"
                    disabled={!pickedCount}
                    onPress={() => {
                      setFilled(applyFillSuggestions(store, picked));
                      setTicked(new Set());
                      setUnticked(new Set());
                    }}
                  >
                    {pickedCount ? `Fill in ${pickedCount} ${pickedCount === 1 ? 'transaction' : 'transactions'}` : 'Tick a suggestion'}
                  </Button>
                </View>
              ) : null}
            </>
          )}
        </Card>

        <Text variant="titleMedium" style={styles.heading}>
          Rules
        </Text>
        {rules.length ? (
          <Card padded={false}>
            {rules.map((r, i) => {
              const c = byId.get(r.categoryId);
              const notes = [
                r.type === 'merchant' ? 'Payee is' : 'Contains',
                r.kind === 'income' ? 'income' : null,
                r.learned ? 'from your change' : null,
                r.private ? 'this phone only' : null,
                c ? null : 'category removed',
              ].filter(Boolean);
              return (
                <Pressable
                  key={r.id}
                  onPress={() => open(r)}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyLarge" numberOfLines={1}>
                      {r.type === 'keyword' ? `“${r.label}”` : r.label}
                    </Text>
                    <Text variant="bodySmall" style={muted(theme)}>
                      {notes.join(' · ')}
                    </Text>
                  </View>
                  {c ? (
                    <View style={styles.cat}>
                      <Text variant="labelMedium" numberOfLines={1} style={{ maxWidth: 130 }}>
                        {c.name}
                      </Text>
                      <CategoryAvatar icon={c.icon} color={c.color} size={32} />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </Card>
        ) : (
          <EmptyState
            icon="auto-fix"
            title="No rules yet"
            body="Change a suggested category while reviewing an SMS or a bank statement, or tick “Use … from now on” after editing a transaction, and a rule appears here. You can also add one for words like “petrol pump”."
          />
        )}
        <Button mode="contained-tonal" icon="plus" onPress={() => open()}>
          Add a rule
        </Button>
      </ScrollView>

      <Portal>
        <Dialog visible={!!draft} onDismiss={() => setDraft(null)} style={{ maxWidth: 520, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>{draft?.id ? 'Edit rule' : 'New rule'}</Dialog.Title>
          <Dialog.ScrollArea style={{ maxHeight: 480, paddingHorizontal: 16 }}>
            <ScrollView contentContainerStyle={{ gap: 12, paddingVertical: 8 }} keyboardShouldPersistTaps="handled">
              <SegmentedButtons
                value={draft?.type ?? 'keyword'}
                onValueChange={(v) => setDraft((d) => d && { ...d, type: v as RuleType })}
                density="small"
                buttons={[
                  { value: 'merchant', label: 'Payee is' },
                  { value: 'keyword', label: 'Contains words' },
                ]}
              />
              <TextInput
                mode="outlined"
                dense
                label={draft?.type === 'merchant' ? 'Payee (e.g. Swiggy)' : 'Words (e.g. petrol pump)'}
                value={draft?.text ?? ''}
                onChangeText={(text) => setDraft((d) => d && { ...d, text })}
              />
              <HelperText type="info" style={{ marginTop: -8 }}>
                {draft?.type === 'merchant'
                  ? 'Matches this payee however the bank writes it (SWIGGY, Swiggy BLR, swiggy@ybl), but not Swiggy Instamart.'
                  : 'Matches payees and SMS or statement text with these words, e.g. “Sai Petrol Pump”.'}
              </HelperText>
              <SegmentedButtons
                value={draft?.kind ?? 'expense'}
                onValueChange={(v) => setDraft((d) => d && { ...d, kind: v as CatKind, categoryId: null })}
                density="small"
                buttons={[
                  { value: 'expense', label: 'Spending' },
                  { value: 'income', label: 'Income' },
                ]}
              />
              <View style={styles.chips}>
                {kindCats.map((c) => (
                  <Chip
                    key={c.id}
                    icon={c.icon}
                    compact
                    selected={draft?.categoryId === c.id}
                    onPress={() => setDraft((d) => d && { ...d, categoryId: c.id })}
                  >
                    {c.name}
                  </Chip>
                ))}
              </View>
              {pastMatches.length ? (
                <Checkbox.Item
                  label={`Also change ${pastMatches.length} past ${pastMatches.length === 1 ? 'transaction' : 'transactions'} that match`}
                  status={draft?.applyToPast ? 'checked' : 'unchecked'}
                  onPress={() => setDraft((d) => d && { ...d, applyToPast: !d.applyToPast })}
                  position="leading"
                  labelStyle={{ textAlign: 'left' }}
                  style={{ paddingHorizontal: 0 }}
                />
              ) : null}
              {draft?.private ? (
                <Text variant="bodySmall" style={muted(theme)}>
                  Kept on this phone only: it came from a private account.
                </Text>
              ) : null}
              {error ? <HelperText type="error">{error}</HelperText> : null}
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            {draft?.id ? (
              <Button
                textColor={theme.colors.error}
                onPress={() => {
                  deleteRule(store, draft.id!);
                  setDraft(null);
                }}
              >
                Delete
              </Button>
            ) : null}
            <Button onPress={() => setDraft(null)}>Cancel</Button>
            <Button mode="contained" onPress={save}>
              Save
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  heading: { marginTop: 8, fontWeight: '700' },
  pad: { paddingHorizontal: 16, paddingVertical: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 },
  cat: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
