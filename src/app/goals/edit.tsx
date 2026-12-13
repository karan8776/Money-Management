import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, HelperText, Text, TextInput, useTheme } from 'react-native-paper';

import type { GoalKind } from '@/db/schema';
import { today } from '@/domain/dates';
import { monthsUntil, planGoal } from '@/domain/goals';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { averageMonthlyExpense, contributions, deleteGoal, getGoal, listGoals, saveGoal, setGoalAccounts, targetDateIn } from '@/repos/goals';
import { accountBalances } from '@/repos/reports';
import { GOAL_TEMPLATES, goalTemplate } from '@/seed/defaults';
import { Card, muted } from '@/ui/components';
import { useHideAmounts, useStore } from '@/ui/data';
import { bpToInput, inputToBp, monthYear } from '@/ui/format';
import { goBack } from '@/ui/nav';

export default function EditGoal() {
  const store = useStore();
  const theme = useTheme();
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
        const id = saveGoal(
          store,
          { name, kind, icon, color, target: targetPaise, targetDate, inflationBp: inflBp, returnBp: retBp },
          existing?.id,
        );
        setGoalAccounts(store, id, linked);
      });
      goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: existing ? 'Edit goal' : 'New goal' }} />
      <Text variant="labelLarge">Goal</Text>
      <View style={styles.chips}>
        {GOAL_TEMPLATES.map((g) => (
          <Chip key={g.kind} icon={g.icon} selected={kind === g.kind} onPress={() => pickTemplate(g.kind)}>
            {g.name}
          </Chip>
        ))}
      </View>
      {template.hint ? (
        <Text variant="bodySmall" style={muted(theme)}>
          {template.hint}
        </Text>
      ) : null}
      <TextInput mode="outlined" label="Name" value={name} onChangeText={setName} />
      <TextInput mode="outlined" label="Cost in today’s money (₹)" keyboardType="decimal-pad" value={target} onChangeText={setTarget} />
      {suggestion ? (
        <Button mode="text" icon="lightbulb-on-outline" compact style={{ alignSelf: 'flex-start' }} onPress={() => setTarget(paiseToInput(suggestion.amount))}>
          {`Use ${inr(suggestion.amount)}: ${suggestion.text}`}
        </Button>
      ) : null}
      <View style={[styles.row, { gap: 8 }]}>
        <TextInput mode="outlined" label="Years away" keyboardType="decimal-pad" value={years} onChangeText={setYears} style={{ flex: 1 }} />
        <TextInput mode="outlined" label="Inflation %" keyboardType="decimal-pad" value={inflation} onChangeText={setInflation} style={{ flex: 1 }} />
        <TextInput mode="outlined" label="Return %" keyboardType="decimal-pad" value={ret} onChangeText={setRet} style={{ flex: 1 }} />
      </View>
      <HelperText type="info" style={{ paddingHorizontal: 0 }}>
        {targetDate ? `Target: ${monthYear(targetDate)}. ` : ''}Return is what the money saved for it earns a year: about 6–7% in FD/RD or debt, 10–12% in
        equity over 7+ years.
      </HelperText>

      {balances.length ? (
        <>
          <Text variant="labelLarge">Accounts saving for it</Text>
          <View style={styles.chips}>
            {balances.map((b) => {
              const other = b.account.goalId && b.account.goalId !== existing?.id ? goalNames.get(b.account.goalId) : undefined;
              const on = linked.includes(b.account.id);
              return (
                <Chip
                  key={b.account.id}
                  selected={on}
                  onPress={() => setLinked((l) => (on ? l.filter((x) => x !== b.account.id) : [...l, b.account.id]))}
                >
                  {`${b.account.name}${other && !on ? ` (in ${other})` : ''}`}
                </Chip>
              );
            })}
          </View>
          <Text variant="bodySmall" style={muted(theme)}>
            Their whole value counts towards this goal; an account counts towards one goal. You can also set money aside on the goal
            itself.
          </Text>
        </>
      ) : null}

      {preview ? (
        <Card style={{ backgroundColor: theme.colors.secondaryContainer, borderColor: 'transparent' }}>
          <Text variant="bodyMedium" style={{ color: theme.colors.onSecondaryContainer }}>
            {preview.status === 'achieved'
              ? `You already have ${inr(saved)}, enough for ${inr(preview.futureTarget)}.`
              : `It will cost about ${inr(preview.futureTarget)} by then. ${saved ? `With ${inr(saved)} saved, put` : 'Put'} away ${inr(
                  preview.monthlyNeeded,
                )} a month to get there.`}
          </Text>
        </Card>
      ) : null}

      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Button mode="contained" onPress={save} contentStyle={{ paddingVertical: 6 }} style={{ marginTop: 8 }}>
        Save goal
      </Button>
      {existing ? (
        <Button
          textColor={theme.colors.error}
          onPress={() => {
            if (!confirmDelete) return setConfirmDelete(true);
            deleteGoal(store, existing.id);
            goBack();
          }}
        >
          {confirmDelete ? 'Tap again to delete the goal' : 'Delete goal'}
        </Button>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
