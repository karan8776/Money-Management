import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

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
import { CategoryAvatar, EmptyState } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, CheckRow, Chip, Choices, Field, Hint, ListGroup, ListRow, SegmentedControl, Sheet } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { layout, radius, space, type } from '@/ui/tokens';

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
  const p = useTokens();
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
    (s) =>
      draft && draft.categoryId && match.length >= 2
        ? transactionsForRule(s, { type: draft.type, match, kind: draft.kind, categoryId: draft.categoryId })
        : [],
    [draft?.type, match, draft?.kind, draft?.categoryId],
  );

  function save() {
    if (!draft) return;
    if (!draft.categoryId) return setError('Pick a category.');
    if (match.length < 2) return setError(draft.type === 'merchant' ? 'Enter the payee’s name.' : 'Enter a word or two to look for.');
    store.batch(() => {
      const id = saveRule(store, { type: draft.type, text: draft.text, kind: draft.kind, categoryId: draft.categoryId!, private: draft.private });
      if (draft.id && id !== draft.id) deleteRule(store, draft.id);
      if (draft.applyToPast && pastMatches.length)
        recategorize(
          store,
          pastMatches.map((t) => t.id),
          draft.categoryId!,
        );
    });
    setDraft(null);
  }

  const kindCats = categories.filter((c) => c.kind === (draft?.kind ?? 'expense'));

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Category rules' }} />
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={[styles.order, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
          <Text style={[type.label, { color: p.inkMuted }]}>NEW TRANSACTIONS GET A CATEGORY FROM</Text>
          <View style={styles.steps}>
            {['Your rules', 'Your past choices', 'Similar payees', 'Known merchants'].map((x, i) => (
              <View key={x} style={[styles.step, { backgroundColor: i === 0 ? (p.mode === 'dark' ? p.lime : p.ink) : p.surface }]}>
                <Text style={[type.label, { color: i === 0 ? (p.mode === 'dark' ? p.onLime : p.lime) : p.inkMuted }]}>{i + 1}</Text>
                <Text style={[type.label, { color: i === 0 ? (p.mode === 'dark' ? p.onLime : '#FFFFFF') : p.ink }]}>{x}</Text>
              </View>
            ))}
          </View>
          <Text style={[type.bodySm, { color: p.inkMuted }]}>Recent choices count most. All of it is worked out on this phone.</Text>
        </View>

        <ListGroup title="Missing categories">
          {fill.total === 0 ? (
            <ListRow
              icon="check-circle-outline"
              title={filled ? `Done: ${filled} filled in` : 'All categorized'}
              description="Every transaction has a category."
            />
          ) : (
            <Text style={[type.body, styles.pad, { color: p.ink }]}>
              {`${fill.total} ${fill.total === 1 ? 'transaction has' : 'transactions have'} no category. `}
              <Text style={{ color: p.inkMuted }}>
                {fill.suggestions.length
                  ? 'Tick the suggestions to use; unsure guesses start unticked.'
                  : 'There’s nothing to suggest for them yet: categorize a few by hand and the app learns.'}
              </Text>
            </Text>
          )}
          {fill.total
            ? fill.suggestions.map((f) => {
                const c = byId.get(f.categoryId);
                return (
                  <CheckRow
                    key={f.key}
                    checked={isPicked(f)}
                    onPress={() => toggle(f)}
                    label={`${f.merchant}${f.ids.length > 1 ? ` ×${f.ids.length}` : ''}${f.kind === 'income' ? ' (income)' : ''}`}
                    description={`${c?.name ?? 'Category'} · from ${SOURCE[f.source]}${f.sure ? '' : ', a guess'}`}
                    right={c ? <CategoryAvatar icon={c.icon} color={c.color} size={32} /> : undefined}
                    style={styles.checkRow}
                  />
                );
              })
            : null}
          {fill.total && fill.suggestions.length ? (
            <View style={styles.pad}>
              <Button
                mode="contained"
                icon="auto-fix"
                disabled={!pickedCount}
                style={{ alignSelf: 'stretch' }}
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
        </ListGroup>

        {rules.length ? (
          <ListGroup title={`Rules · ${rules.length}`}>
            {rules.map((r) => {
              const c = byId.get(r.categoryId);
              const notes = [
                r.type === 'merchant' ? 'Payee is' : 'Contains',
                r.kind === 'income' ? 'income' : null,
                r.learned ? 'from your change' : null,
                r.private ? 'this phone only' : null,
                c ? null : 'category removed',
              ].filter(Boolean);
              return (
                <ListRow
                  key={r.id}
                  icon={r.type === 'merchant' ? 'storefront-outline' : 'format-quote-open'}
                  title={r.type === 'keyword' ? `“${r.label}”` : r.label}
                  description={notes.join(' · ')}
                  onPress={() => open(r)}
                  right={
                    c ? (
                      <View style={styles.cat}>
                        <Text style={[type.label, { color: p.inkMuted, maxWidth: 120 }]} numberOfLines={1}>
                          {c.name}
                        </Text>
                        <CategoryAvatar icon={c.icon} color={c.color} size={32} />
                      </View>
                    ) : undefined
                  }
                />
              );
            })}
          </ListGroup>
        ) : (
          <EmptyState
            icon="auto-fix"
            title="No rules yet"
            body="Change a suggested category while reviewing an SMS or a bank statement, or tick “Use … from now on” after editing a transaction, and a rule appears here. You can also add one for words like “petrol pump”."
          />
        )}
        <Button mode="tonal" icon="plus" onPress={() => open()} style={{ alignSelf: 'stretch', marginTop: -space.md }}>
          Add a rule
        </Button>
      </ScrollView>

      <Sheet
        visible={!!draft}
        onDismiss={() => setDraft(null)}
        title={draft?.id ? 'Edit rule' : 'New rule'}
        footer={
          <>
            {draft?.id ? (
              <Button
                danger
                icon="delete-outline"
                onPress={() => {
                  deleteRule(store, draft.id!);
                  setDraft(null);
                }}
                style={{ marginRight: 'auto' }}
              >
                Delete
              </Button>
            ) : null}
            <Button onPress={() => setDraft(null)}>Cancel</Button>
            <Button mode="contained" icon="check" onPress={save}>
              Save
            </Button>
          </>
        }
      >
        <SegmentedControl
          value={draft?.type ?? 'keyword'}
          onValueChange={(v) => setDraft((d) => d && { ...d, type: v })}
          buttons={[
            { value: 'merchant', label: 'Payee is', icon: 'storefront-outline' },
            { value: 'keyword', label: 'Contains words', icon: 'format-quote-open' },
          ]}
        />
        <View style={{ gap: space.xs }}>
          <Field
            dense
            label={draft?.type === 'merchant' ? 'Payee (e.g. Swiggy)' : 'Words (e.g. petrol pump)'}
            value={draft?.text ?? ''}
            onChangeText={(text) => setDraft((d) => d && { ...d, text })}
            style={{ backgroundColor: p.raised }}
          />
          <Hint>
            {draft?.type === 'merchant'
              ? 'Matches this payee however the bank writes it (SWIGGY, Swiggy BLR, swiggy@ybl), but not Swiggy Instamart.'
              : 'Matches payees and SMS or statement text with these words, e.g. “Sai Petrol Pump”.'}
          </Hint>
        </View>
        <SegmentedControl
          value={draft?.kind ?? 'expense'}
          onValueChange={(v) => setDraft((d) => d && { ...d, kind: v, categoryId: null })}
          buttons={[
            { value: 'expense', label: 'Spending' },
            { value: 'income', label: 'Income' },
          ]}
        />
        <Choices label="Category">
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
        </Choices>
        {pastMatches.length ? (
          <CheckRow
            label={`Also change ${pastMatches.length} past ${pastMatches.length === 1 ? 'transaction' : 'transactions'} that match`}
            checked={!!draft?.applyToPast}
            onPress={() => setDraft((d) => d && { ...d, applyToPast: !d.applyToPast })}
          />
        ) : null}
        {draft?.private ? <Hint>Kept on this phone only: it came from a private account.</Hint> : null}
        <Hint error>{error}</Hint>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  order: { borderRadius: radius.lg, padding: space.lg, gap: space.md },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: radius.pill },
  pad: { paddingHorizontal: 16, paddingVertical: 14 },
  checkRow: { paddingHorizontal: 16 },
  cat: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
