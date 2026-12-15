import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, HelperText, Portal, Text, TextInput, useTheme } from 'react-native-paper';

import { suggest503020, suggestLimitFromHistory, type BudgetPace } from '@/domain/budget';
import { today } from '@/domain/dates';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { daysElapsed, periodFor, periodLengthDays, shiftPeriod } from '@/domain/period';
import { budgetViews, removeBudget, setBudget, type BudgetView } from '@/repos/budgets';
import { categoryHistory, categoryTotals, periodTotals } from '@/repos/reports';
import { listCategories, monthStartDay } from '@/repos/setup';
import { Card, CategoryAvatar, EmptyState, Money, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { useTabBarInset } from '@/ui/tab-bar';

const PACE_LABEL: Record<BudgetPace, string> = {
  no_budget: '',
  under: 'Well within budget',
  on_track: 'On track',
  too_fast: 'Spending too fast',
  exceeded: 'Over budget',
};

export default function Budgets() {
  const theme = useTheme();
  const bottomInset = useTabBarInset();
  const store = useStore();
  const t = useTone();
  const hidden = useHideAmounts();
  const startDay = useQuery(monthStartDay);
  const period = useMemo(() => periodFor(today(), startDay), [startDay]);
  const prev = useMemo(() => [3, 2, 1].map((n) => shiftPeriod(period, -n, startDay)), [period, startDay]);

  const views = useQuery((s) => budgetViews(s, period, today()), [period]);
  const spentByCat = useQuery((s) => categoryTotals(s, period), [period]);
  const history = useQuery((s) => categoryHistory(s, prev), [prev]);
  const lastIncome = useQuery((s) => periodTotals(s, prev[2]).income || periodTotals(s, period).income, [prev, period]);
  const expenseCats = useQuery((s) => listCategories(s, 'expense'));
  const groupSpend = useMemo(() => {
    const g = { needs: 0, wants: 0, savings: 0 };
    for (const c of spentByCat) if (c.group && c.group in g) g[c.group as keyof typeof g] += c.total;
    return g;
  }, [spentByCat]);

  const [editing, setEditing] = useState<{ categoryId: string | null; budgetId?: string; amount: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const budgeted = new Set(views.map((v) => v.budget.categoryId));
  const unbudgeted = spentByCat.filter((c) => c.categoryId && !budgeted.has(c.categoryId)).slice(0, 6);
  const suggestionFor = (categoryId: string | null) => {
    if (categoryId === null) return 0;
    return suggestLimitFromHistory(history.get(categoryId) ?? []);
  };
  const rule = suggest503020(lastIncome);

  function save() {
    if (!editing) return;
    const paise = parseRupeesToPaise(editing.amount);
    if (!paise) return setError('Enter a monthly amount.');
    setBudget(store, editing.categoryId, paise);
    setEditing(null);
    setError(null);
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
        <Text variant="bodyMedium" style={muted(theme)}>
          {period.rangeLabel}: {Math.round((daysElapsed(period, today()) / periodLengthDays(period)) * 100)}% of the month gone
        </Text>

        {views.length === 0 ? (
          <Card>
            <EmptyState
              icon="chart-donut"
              title="No budgets yet"
              body="Budgets are the simplest way to spend less: set a monthly limit for the categories where money leaks."
              action={
                <Button mode="contained" onPress={() => setEditing({ categoryId: null, amount: '' })}>
                  Set a monthly total
                </Button>
              }
            />
          </Card>
        ) : (
          views.map((v) => <BudgetRow key={v.budget.id} v={v} onPress={() => setEditing({ categoryId: v.budget.categoryId, budgetId: v.budget.id, amount: paiseToInput(v.budget.amount) })} />)
        )}

        {lastIncome > 0 ? (
          <>
            <SectionTitle title="50/30/20 check" />
            <Card>
              <Text variant="bodyMedium" style={[muted(theme), { marginBottom: 12 }]}>
                A simple guide for {hidden ? 'your' : formatINR(lastIncome, { compact: true })} monthly income: about half for needs, 30% for wants and at least 20% for
                savings & investments.
              </Text>
              {(['needs', 'wants', 'savings'] as const).map((g) => {
                const target = rule[g];
                const spent = groupSpend[g];
                const pct = target ? Math.round((spent / target) * 100) : 0;
                const bad = g === 'savings' ? false : pct > 100;
                return (
                  <View key={g} style={{ gap: 4, marginBottom: 10 }}>
                    <View style={styles.between}>
                      <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                        {g === 'needs' ? 'Needs (50%)' : g === 'wants' ? 'Wants (30%)' : 'Savings & SIPs (20%)'}
                      </Text>
                      <Text variant="bodySmall" style={muted(theme)}>
                        {hidden ? '••••' : `${formatINR(spent, { compact: true })} of ${formatINR(target, { compact: true })}`}
                      </Text>
                    </View>
                    <ProgressBar value={pct} color={g === 'savings' ? t.income : bad ? t.expense : theme.colors.primary} />
                  </View>
                );
              })}
              <HelperText type="info" style={{ paddingHorizontal: 0 }}>
                Record SIPs and other investments under “Investments” so they count as savings.
              </HelperText>
            </Card>
          </>
        ) : null}

        {unbudgeted.length ? (
          <>
            <SectionTitle title="Spending without a budget" />
            <Card padded={false}>
              {unbudgeted.map((c, i) => {
                const suggestion = suggestionFor(c.categoryId);
                return (
                  <Pressable
                    key={c.categoryId}
                    onPress={() => setEditing({ categoryId: c.categoryId, amount: suggestion ? paiseToInput(suggestion) : '' })}
                    style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
                  >
                    <CategoryAvatar icon={c.icon} color={c.color} size={36} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                        {c.name}
                      </Text>
                      <Text variant="bodySmall" style={muted(theme)}>
                        {suggestion && !hidden ? `Tap to set · suggested ${formatINR(suggestion)}` : 'Tap to set a limit'}
                      </Text>
                    </View>
                    <Money value={c.total} variant="bodyMedium" />
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : null}

        <Button mode="outlined" icon="plus" onPress={() => setEditing({ categoryId: expenseCats[0]?.id ?? null, amount: '' })} style={{ marginTop: 8 }}>
          Add a budget
        </Button>
      </ScrollView>

      <Portal>
        <Dialog visible={!!editing} onDismiss={() => setEditing(null)} style={{ maxWidth: 520, alignSelf: 'center', width: '92%' }}>
          <Dialog.Title>{editing?.budgetId ? 'Edit budget' : 'New monthly budget'}</Dialog.Title>
          <Dialog.ScrollArea style={{ maxHeight: 420, paddingHorizontal: 16 }}>
            <ScrollView contentContainerStyle={{ gap: 12, paddingVertical: 8 }} keyboardShouldPersistTaps="handled">
              {!editing?.budgetId ? (
                <View style={styles.chips}>
                  <Chip selected={editing?.categoryId === null} onPress={() => setEditing((e) => e && { ...e, categoryId: null })}>
                    Total spending
                  </Chip>
                  {expenseCats
                    .filter((c) => !budgeted.has(c.id))
                    .map((c) => (
                      <Chip
                        key={c.id}
                        selected={editing?.categoryId === c.id}
                        onPress={() => {
                          const s = suggestionFor(c.id);
                          setEditing((e) => e && { ...e, categoryId: c.id, amount: s ? paiseToInput(s) : e.amount });
                        }}
                      >
                        {c.name}
                      </Chip>
                    ))}
                </View>
              ) : null}
              <TextInput
                mode="outlined"
                label="Monthly limit (₹)"
                keyboardType="decimal-pad"
                value={editing?.amount ?? ''}
                onChangeText={(amount) => setEditing((e) => e && { ...e, amount })}
              />
              {editing && suggestionFor(editing.categoryId) ? (
                <HelperText type="info">You usually spend about {formatINR(suggestionFor(editing.categoryId))} a month here.</HelperText>
              ) : null}
              {error ? <HelperText type="error">{error}</HelperText> : null}
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            {editing?.budgetId ? (
              <Button
                textColor={theme.colors.error}
                onPress={() => {
                  removeBudget(store, editing.budgetId!);
                  setEditing(null);
                }}
              >
                Remove
              </Button>
            ) : null}
            <Button onPress={() => setEditing(null)}>Cancel</Button>
            <Button mode="contained" onPress={save}>
              Save
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

function BudgetRow({ v, onPress }: { v: BudgetView; onPress: () => void }) {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const s = v.status;
  const color = s.pace === 'exceeded' ? t.expense : s.pace === 'too_fast' ? t.warning : v.budget.categoryId ? v.color : theme.colors.primary;
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card style={{ gap: 10 }}>
        <View style={[styles.between, { gap: 12 }]}>
          <CategoryAvatar icon={v.icon} color={v.color} size={40} />
          <View style={{ flex: 1 }}>
            <Text variant="titleSmall" style={{ fontWeight: '700' }}>
              {v.name}
            </Text>
            <Text variant="bodySmall" style={{ color }}>
              {PACE_LABEL[s.pace]}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Money value={s.spent} variant="titleSmall" style={{ fontWeight: '700' }} />
            <Text variant="bodySmall" style={muted(theme)}>
              of {hidden ? '••••' : formatINR(s.limit)}
            </Text>
          </View>
        </View>
        <View>
          <ProgressBar value={s.usedPct} color={color} />
          {/* Marker for how much of the month has passed */}
          <View style={[styles.marker, { left: `${Math.min(100, s.timePct)}%`, backgroundColor: theme.colors.onSurface }]} />
        </View>
        <Text variant="bodySmall" style={muted(theme)}>
          {hidden
            ? `${s.usedPct}% used`
            : s.remaining >= 0
              ? `${formatINR(s.remaining)} left · up to ${formatINR(s.dailyAllowance)}/day · projected ${formatINR(s.projected, { compact: true })}`
              : `${formatINR(-s.remaining)} over the limit`}
        </Text>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 120, maxWidth: 720, width: '100%', alignSelf: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  marker: { position: 'absolute', top: -3, width: 2, height: 14, borderRadius: 1, opacity: 0.5 },
});
