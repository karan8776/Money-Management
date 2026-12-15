import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { GoalKind } from '@/db/schema';
import { today } from '@/domain/dates';
import { monthsUntil, planGoal } from '@/domain/goals';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { averageMonthlyExpense, contributions, deleteGoal, getGoal, listGoals, saveGoal, setGoalAccounts, targetDateIn } from '@/repos/goals';
import { accountBalances } from '@/repos/reports';
import { GOAL_TEMPLATES, goalTemplate } from '@/seed/defaults';
import { useHideAmounts, useStore } from '@/ui/data';
import { bpToInput, inputToBp, monthYear } from '@/ui/format';
import { Button, Callout, Chip, Choices, Field, Hint, Section } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { useTokens } from '@/ui/theme';
import { layout, space } from '@/ui/tokens';

export default function EditGoal() {
  const store = useStore();
  const t = useTokens();
  const hidden = useHideAmounts();
  const params = useLocalSearchParams<{ id?: string; kind?: GoalKind }>();
  const todayISO = today();
  const existing = params.id ? getGoal(store, params.id) : undefined;
  const start = goalTemplate(existing?.kind ?? params.kind ?? 'other');

  const balances = useMemo(() => accountBalances(store).filter((b) => !['credit_card', 'loan'].includes(b.account.type)), [store]);
  const goalNames = useMemo(() => new Map(listGoals(store, true).map((g) => [g.id, g.name])), [store]);
  const setAside = useMemo(() => (existing ? contributions(store, existing.id).reduce((s, c) => s + c.amount, 0) : 0), [store, existing]);
  const avgExpense = useMemo(() => averageMonthlyExpense(store, todayISO), [store, todayISO]);

  const [kind, setKind] = useState<GoalKind>(existing?.kind ?? start.kind);
  const [name, setName] = useState(existing?.name ?? (params.kind ? start.name : ''));
  const [icon, setIcon] = useState(existing?.icon ?? start.icon);
  const [color, setColor] = useState(existing?.color ?? start.color);
  const [target, setTarget] = useState(existing ? paiseToInput(existing.target) : '');
  // Years shown for an existing goal; left unchanged, the goal keeps its exact date.
  const initialYears = existing ? String(Math.round((Math.max(1, monthsUntil(todayISO, existing.targetDate)) / 12) * 10) / 10) : String(start.years);
  const [years, setYears] = useState(initialYears);
  const [inflation, setInflation] = useState(existing ? bpToInput(existing.inflationBp) : String(start.inflationPct));
  const [ret, setRet] = useState(existing ? bpToInput(existing.returnBp) : String(start.returnPct));
  const [linked, setLinked] = useState<string[]>(existing ? balances.filter((b) => b.account.goalId === existing.id).map((b) => b.account.id) : []);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const template = goalTemplate(kind);
  const yearsNum = Number(years.replace(',', '.'));
  const targetDate =
    existing && years === initialYears ? existing.targetDate : Number.isFinite(yearsNum) && yearsNum > 0 ? targetDateIn(todayISO, yearsNum) : null;
  const targetPaise = parseRupeesToPaise(target);
  const inflBp = inputToBp(inflation);
  const retBp = inputToBp(ret);
  const saved = balances.filter((b) => linked.includes(b.account.id)).reduce((s, b) => s + Math.max(0, b.value), 0) + setAside;
  const preview =
    targetPaise && targetDate && typeof inflBp === 'number' && typeof retBp === 'number'
      ? planGoal({ target: targetPaise, targetDate, today: todayISO, inflationPct: inflBp / 100, returnPct: retBp / 100, saved, monthlyPace: 0 })
      : null;

  const suggestion =
    avgExpense > 0 && kind === 'emergency'
      ? { amount: avgExpense * 6, text: `6 × your monthly spending of ${formatINR(avgExpense, { compact: true })}` }
      : avgExpense > 0 && kind === 'retirement'
        ? { amount: avgExpense * 12 * 25, text: `25 years of your current spending (${formatINR(avgExpense, { compact: true })}/month)` }
        : null;

  function pickTemplate(k: GoalKind) {
    const t = goalTemplate(k);
    setKind(k);
    if (!name.trim() || GOAL_TEMPLATES.some((g) => g.name === name)) setName(t.name);
    setIcon(t.icon);
    setColor(t.color);
    setYears(String(t.years));
    setInflation(String(t.inflationPct));
    setRet(String(t.returnPct));
  }

  function save() {
    if (!targetPaise) return setError('Enter what the goal costs in today’s money.');
    if (!targetDate) return setError('Enter how many years away it is.');
    if (typeof inflBp !== 'number' || typeof retBp !== 'number') return setError('Enter inflation and return like 6 or 7.5');
    try {
      store.batch(() => {
        const id = saveGoal(store, { name, kind, icon, color, target: targetPaise, targetDate, inflationBp: inflBp, returnBp: retBp }, existing?.id);
        setGoalAccounts(store, id, linked);
      });
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: t.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit goal' : 'New goal' }} />
      <Section title="Goal">
        <Choices>
          {GOAL_TEMPLATES.map((g) => (
            <Chip key={g.kind} icon={g.icon} selected={kind === g.kind} onPress={() => pickTemplate(g.kind)}>
              {g.name}
            </Chip>
          ))}
        </Choices>
        {template.hint ? <Hint>{template.hint}</Hint> : null}
        <Field label="Name" value={name} onChangeText={setName} />
        <View style={{ gap: space.xs }}>
          <Field label="Cost in today’s money (₹)" keyboardType="decimal-pad" value={target} onChangeText={setTarget} />
          {suggestion ? (
            <Button mode="text" icon="lightbulb-on-outline" compact onPress={() => setTarget(paiseToInput(suggestion.amount))}>
              {`Use ${inr(suggestion.amount)}: ${suggestion.text}`}
            </Button>
          ) : null}
        </View>
      </Section>

      <Section
        title="When & growth"
        footnote={`${targetDate ? `Target: ${monthYear(targetDate)}. ` : ''}Return is what the money saved for it earns a year: about 6–7% in FD/RD or debt, 10–12% in equity over 7+ years.`}
      >
        <View style={styles.trio}>
          <Field label="Years away" keyboardType="decimal-pad" value={years} onChangeText={setYears} style={styles.third} />
          <Field label="Inflation %" keyboardType="decimal-pad" value={inflation} onChangeText={setInflation} style={styles.third} />
          <Field label="Return %" keyboardType="decimal-pad" value={ret} onChangeText={setRet} style={styles.third} />
        </View>
      </Section>

      {balances.length ? (
        <Section
          title="Accounts saving for it"
          footnote="Their whole value counts towards this goal; an account counts towards one goal. You can also set money aside on the goal itself."
        >
          <Choices>
            {balances.map((b) => {
              const other = b.account.goalId && b.account.goalId !== existing?.id ? goalNames.get(b.account.goalId) : undefined;
              const on = linked.includes(b.account.id);
              return (
                <Chip
                  key={b.account.id}
                  selected={on}
                  icon="link-variant"
                  onPress={() => setLinked((l) => (on ? l.filter((x) => x !== b.account.id) : [...l, b.account.id]))}
                >
                  {`${b.account.name}${other && !on ? ` (in ${other})` : ''}`}
                </Chip>
              );
            })}
          </Choices>
        </Section>
      ) : null}

      {preview ? (
        <Callout
          tone={preview.status === 'achieved' ? 'success' : 'brand'}
          icon={preview.status === 'achieved' ? 'check-circle-outline' : 'calendar-month-outline'}
          title={preview.status === 'achieved' ? 'Already there' : `${inr(preview.monthlyNeeded)} a month`}
          body={
            preview.status === 'achieved'
              ? `You already have ${inr(saved)}, enough for ${inr(preview.futureTarget)}.`
              : `It will cost about ${inr(preview.futureTarget)} by then. ${saved ? `With ${inr(saved)} saved, put` : 'Put'} away ${inr(preview.monthlyNeeded)} a month to get there.`
          }
        />
      ) : null}

      <View style={{ gap: space.md }}>
        <Hint error>{error}</Hint>
        <Button mode="contained" icon="flag-checkered" onPress={save} style={{ alignSelf: 'stretch' }}>
          Save goal
        </Button>
        {existing ? (
          <Button
            danger
            icon="delete-outline"
            style={{ alignSelf: 'center' }}
            onPress={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              deleteGoal(store, existing.id);
              goBack();
            }}
          >
            {confirmDelete ? 'Tap again to delete the goal' : 'Delete goal'}
          </Button>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.xxl, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  trio: { flexDirection: 'row', gap: space.sm },
  third: { flex: 1, minWidth: 0 },
});
