import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { suggest503020, suggestLimitFromHistory, type BudgetPace } from '@/domain/budget';
import { today } from '@/domain/dates';
import { formatINR, paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { daysElapsed, periodFor, periodLengthDays, shiftPeriod } from '@/domain/period';
import { budgetViews, removeBudget, setBudget, type BudgetView } from '@/repos/budgets';
import { categoryHistory, categoryTotals, periodTotals } from '@/repos/reports';
import { listCategories, monthStartDay } from '@/repos/setup';
import { Card, CategoryAvatar, EmptyState, Icon, Money, SectionTitle } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { haptic } from '@/ui/haptics';
import {
  AmountPad,
  AnimatedAmount,
  Button,
  Chip,
  HeroCard,
  HiddenAware,
  keypadText,
  ListGroup,
  ListRow,
  Overline,
  Pressable,
  Sheet,
  StatGroup,
  StatTile,
  useShake,
} from '@/ui/kit';
import { enter } from '@/ui/motion';
import { useTabBarInset } from '@/ui/tab-bar';
import { useTokens } from '@/ui/theme';
import { dark, layout, radius, space, type, type Palette } from '@/ui/tokens';
import { Meter } from '@/ui/viz';

const PACE: Record<BudgetPace, { label: string; icon: string }> = {
  no_budget: { label: '', icon: 'circle-outline' },
  under: { label: 'Well within', icon: 'check-circle-outline' },
  on_track: { label: 'On track', icon: 'check-circle-outline' },
  too_fast: { label: 'Spending fast', icon: 'speedometer' },
  exceeded: { label: 'Over budget', icon: 'alert-circle-outline' },
};

/** Text tone for a pace (never color alone: each pace also has an icon and a label). */
function paceTone(pace: BudgetPace, p: Palette) {
  return pace === 'exceeded' ? p.negative : pace === 'too_fast' ? p.warning : p.positive;
}
/** Meter fill for a pace. */
function paceFill(pace: BudgetPace, p: Palette) {
  return pace === 'exceeded' ? p.chartExpense : pace === 'too_fast' ? p.warning : p.mode === 'dark' ? p.lime : p.ink;
}

type Editing = { categoryId: string | null; budgetId?: string; amount: string };

function Block({ i, children }: { i: number; children: React.ReactNode }) {
  return (
    <Animated.View entering={enter(i)} style={{ gap: space.md }}>
      {children}
    </Animated.View>
  );
}

export default function Budgets() {
  const p = useTokens();
  const bottomInset = useTabBarInset();
  const store = useStore();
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

  const [editing, setEditing] = useState<Editing | null>(null);
  const [shakeStyle, shake] = useShake();

  const overall = views.find((v) => v.budget.categoryId === null);
  const perCategory = views.filter((v) => v.budget.categoryId !== null);
  const budgeted = new Set(views.map((v) => v.budget.categoryId));
  const unbudgeted = spentByCat.filter((c) => c.categoryId && !budgeted.has(c.categoryId)).slice(0, 6);
  const suggestionFor = (categoryId: string | null) => (categoryId === null ? 0 : suggestLimitFromHistory(history.get(categoryId) ?? []));
  const rule = suggest503020(lastIncome);

  const dayNo = daysElapsed(period, today());
  const days = periodLengthDays(period);
  const monthGone = Math.round((dayNo / days) * 100);

  // The hero shows the overall budget when there is one, otherwise the sum of the category budgets.
  const heroStatus = overall?.status ?? (perCategory.length ? sumStatus(perCategory) : null);
  const inr = (v: number, compact = false) => (hidden ? '₹••••' : formatINR(v, { compact }));

  const open = (e: Editing) => {
    haptic.tap();
    setEditing(e);
  };
  function save() {
    if (!editing) return;
    const paise = parseRupeesToPaise(editing.amount);
    if (!paise) return shake();
    setBudget(store, editing.categoryId, paise);
    haptic.success();
    setEditing(null);
  }

  const suggestion = editing ? suggestionFor(editing.categoryId) : 0;
  const editingName = editing
    ? editing.categoryId === null
      ? 'Total spending'
      : (expenseCats.find((c) => c.id === editing.categoryId)?.name ?? 'Budget')
    : '';

  const hero = (
    <HeroCard>
      <View style={styles.between}>
        <Overline>{overall ? 'Left to spend' : perCategory.length ? `Left across ${perCategory.length} budgets` : period.rangeLabel}</Overline>
        <Text style={[type.label, { color: dark.inkMuted }]}>
          Day {dayNo} of {days}
        </Text>
      </View>
      {heroStatus ? (
        <>
          <HiddenAware
            text={formatINR(Math.abs(heroStatus.remaining))}
            anchor="right"
            color={heroStatus.remaining < 0 ? dark.negative : dark.ink}
            style={{ justifyContent: 'flex-start' }}
            accessibilityLabel={heroStatus.remaining < 0 ? `Over by ${inr(-heroStatus.remaining)}` : `${inr(heroStatus.remaining)} left`}
          />
          {heroStatus.remaining < 0 ? <Text style={[type.titleSm, { color: dark.negative, marginTop: -8 }]}>over the limit</Text> : null}
          <View style={{ gap: space.sm }}>
            <Meter value={heroStatus.usedPct} marker={monthGone} color={paceFill(heroStatus.pace, dark)} />
            <View style={styles.between}>
              <Text style={[type.bodySm, { color: dark.inkMuted }]}>
                {inr(heroStatus.spent)} of {inr(heroStatus.limit)}
              </Text>
              <Text style={[type.bodySm, { color: dark.inkMuted }]}>{monthGone}% of month gone</Text>
            </View>
          </View>
          <View style={[styles.hairline, { backgroundColor: dark.hairline }]} />
          <StatGroup>
            <StatTile label="Per day" amount={Math.max(0, heroStatus.dailyAllowance)} compact />
            <StatTile
              label="Projected"
              amount={heroStatus.projected}
              kind={heroStatus.projected > heroStatus.limit ? 'expense' : undefined}
              compact
            />
            <StatTile label="Used" value={`${heroStatus.usedPct}%`} compact />
          </StatGroup>
        </>
      ) : (
        <View style={{ gap: space.md }}>
          <Text style={[type.headline, { color: dark.ink }]}>Give the month a limit</Text>
          <Text style={[type.body, { color: dark.inkMuted }]}>
            Budgets are the simplest way to spend less. Start with one total, then add limits where money leaks.
          </Text>
          <View style={{ flexDirection: 'row' }}>
            <Button mode="lime" icon="plus" onPress={() => open({ categoryId: null, amount: '' })}>
              Set a monthly total
            </Button>
          </View>
        </View>
      )}
    </HeroCard>
  );

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]}>
        <Block i={0}>
          {heroStatus ? (
            <Pressable
              feedback="none"
              scaleTo={0.99}
              onPress={() =>
                open(
                  overall
                    ? { categoryId: null, budgetId: overall.budget.id, amount: paiseToInput(overall.budget.amount) }
                    : { categoryId: null, amount: '' },
                )
              }
              accessibilityLabel={overall ? 'Edit the monthly total budget' : 'Set a monthly total budget'}
            >
              {hero}
            </Pressable>
          ) : (
            hero
          )}
        </Block>

        {perCategory.length ? (
          <Block i={1}>
            <SectionTitle title="By category" />
            <Card padded={false}>
              {perCategory.map((v, i) => (
                <BudgetRow
                  key={v.budget.id}
                  v={v}
                  first={i === 0}
                  monthGone={monthGone}
                  onPress={() => open({ categoryId: v.budget.categoryId, budgetId: v.budget.id, amount: paiseToInput(v.budget.amount) })}
                />
              ))}
            </Card>
          </Block>
        ) : views.length === 0 ? null : (
          <Block i={1}>
            <Card>
              <EmptyState
                icon="shape-outline"
                title="No category limits yet"
                body="Add one for the categories where money leaks, like eating out or shopping."
              />
            </Card>
          </Block>
        )}

        {lastIncome > 0 ? (
          <Block i={2}>
            <SectionTitle title="50 · 30 · 20" />
            <Card style={{ gap: space.lg }}>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>
                A simple guide for {hidden ? 'your' : formatINR(lastIncome, { compact: true })} monthly income: about half on needs, 30% on wants and
                at least 20% saved or invested.
              </Text>
              {(['needs', 'wants', 'savings'] as const).map((g) => {
                const target = rule[g];
                const spent = groupSpend[g];
                const pct = target ? Math.round((spent / target) * 100) : 0;
                const over = g !== 'savings' && pct > 100;
                return (
                  <View key={g} style={{ gap: space.xs }}>
                    <View style={styles.between}>
                      <Text style={[type.titleSm, { color: p.ink }]}>{g === 'needs' ? 'Needs' : g === 'wants' ? 'Wants' : 'Saved & invested'}</Text>
                      <Text style={[type.bodySm, styles.tnum, { color: over ? p.negative : p.inkMuted }]}>
                        {hidden ? `${pct}%` : `${formatINR(spent, { compact: true })} / ${formatINR(target, { compact: true })}`}
                      </Text>
                    </View>
                    <Meter
                      value={pct}
                      color={g === 'savings' ? p.chartIncome : over ? p.chartExpense : p.mode === 'dark' ? p.lime : p.ink}
                      height={8}
                    />
                  </View>
                );
              })}
              <View style={styles.hintRow}>
                <Icon name="information-outline" size={16} color={p.inkMuted} />
                <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
                  Record SIPs and other investments under “Investments” so they count as savings.
                </Text>
              </View>
            </Card>
          </Block>
        ) : null}

        {unbudgeted.length ? (
          <Block i={3}>
            <ListGroup title="Spending without a limit">
              {unbudgeted.map((c) => {
                const s = suggestionFor(c.categoryId);
                return (
                  <ListRow
                    key={c.categoryId}
                    icon={c.icon}
                    iconColor={c.color}
                    title={c.name}
                    description={s && !hidden ? `Suggested ${formatINR(s)} a month` : 'Tap to set a limit'}
                    right={<Money value={c.total} style={[type.amount, styles.tnum, { color: p.ink }]} />}
                    onPress={() => open({ categoryId: c.categoryId, amount: s ? paiseToInput(s) : '' })}
                  />
                );
              })}
            </ListGroup>
          </Block>
        ) : null}

        <Button
          mode="outlined"
          style={{ alignSelf: 'stretch' }}
          icon="plus"
          onPress={() => open({ categoryId: expenseCats.find((c) => !budgeted.has(c.id))?.id ?? null, amount: '' })}
        >
          Add a budget
        </Button>
      </ScrollView>

      <Sheet
        visible={!!editing}
        onDismiss={() => setEditing(null)}
        title={editing?.budgetId ? `Edit ${editingName.toLowerCase() === 'total spending' ? 'monthly total' : editingName}` : 'New monthly budget'}
        subtitle={editing?.budgetId ? undefined : 'Pick what it covers, then the monthly limit.'}
        footer={
          <View style={styles.footer}>
            {editing?.budgetId ? (
              <Button
                mode="text"
                danger
                icon="trash-can-outline"
                onPress={() => {
                  removeBudget(store, editing.budgetId!);
                  haptic.warning();
                  setEditing(null);
                }}
              >
                Remove
              </Button>
            ) : null}
            <Button mode="contained" icon="check" onPress={save} style={{ flex: 1 }}>
              Save
            </Button>
          </View>
        }
      >
        {editing && !editing.budgetId ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
            {!budgeted.has(null) ? (
              <Chip compact selected={editing.categoryId === null} icon="sigma" onPress={() => setEditing({ ...editing, categoryId: null })}>
                Total spending
              </Chip>
            ) : null}
            {expenseCats
              .filter((c) => !budgeted.has(c.id))
              .map((c) => (
                <Chip
                  key={c.id}
                  compact
                  selected={editing.categoryId === c.id}
                  onPress={() => {
                    const s = suggestionFor(c.id);
                    setEditing({ ...editing, categoryId: c.id, amount: s ? paiseToInput(s) : editing.amount });
                  }}
                >
                  {c.name}
                </Chip>
              ))}
          </ScrollView>
        ) : null}
        {editing ? (
          <View style={{ gap: space.lg }}>
            <Animated.View style={[styles.amountBox, { backgroundColor: p.mode === 'dark' ? p.sunken : p.sunken }, shakeStyle]}>
              <Overline>Monthly limit</Overline>
              <AnimatedAmount text={keypadText(editing.amount)} anchor="left" size={44} color={editing.amount ? p.ink : p.inkFaint} />
              {suggestion ? (
                <Pressable
                  feedback="select"
                  onPress={() => setEditing({ ...editing, amount: paiseToInput(suggestion) })}
                  style={styles.suggest}
                  accessibilityLabel={`Use the usual ${formatINR(suggestion)}`}
                >
                  <Icon name="history" size={16} color={p.link} />
                  <Text style={[type.label, { color: p.link }]}>You usually spend about {inr(suggestion)}. Use it</Text>
                </Pressable>
              ) : null}
            </Animated.View>
            <AmountPad value={editing.amount} onChange={(amount) => setEditing({ ...editing, amount })} onReject={shake} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

function sumStatus(vs: BudgetView[]): BudgetView['status'] {
  const limit = vs.reduce((s, v) => s + v.status.limit, 0);
  const spent = vs.reduce((s, v) => s + v.status.spent, 0);
  const projected = vs.reduce((s, v) => s + v.status.projected, 0);
  const dailyAllowance = vs.reduce((s, v) => s + Math.max(0, v.status.dailyAllowance), 0);
  const usedPct = limit ? Math.round((spent / limit) * 100) : 0;
  const timePct = vs[0]?.status.timePct ?? 0;
  const pace: BudgetPace = spent > limit ? 'exceeded' : usedPct > timePct + 10 ? 'too_fast' : usedPct < timePct - 10 ? 'under' : 'on_track';
  return { limit, spent, remaining: limit - spent, usedPct, timePct, projected, dailyAllowance, pace };
}

function BudgetRow({ v, first, monthGone, onPress }: { v: BudgetView; first: boolean; monthGone: number; onPress: () => void }) {
  const p = useTokens();
  const hidden = useHideAmounts();
  const s = v.status;
  const pace = PACE[s.pace];
  const tone = paceTone(s.pace, p);
  return (
    <Pressable onPress={onPress} scaleTo={0.99} style={styles.row} accessibilityLabel={`${v.name}, ${pace.label}`}>
      {!first ? <View style={[styles.sep, { backgroundColor: p.hairline }]} /> : null}
      <View style={styles.rowTop}>
        <CategoryAvatar icon={v.icon} color={v.color} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
            {v.name}
          </Text>
          <View style={styles.pace}>
            <Icon name={pace.icon} size={14} color={tone} />
            <Text style={[type.bodySm, { color: tone }]}>{pace.label}</Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Money value={s.spent} style={[type.amount, styles.tnum, { color: p.ink }]} />
          <Text style={[type.bodySm, styles.tnum, { color: p.inkMuted }]}>of {hidden ? '••••' : formatINR(s.limit, { compact: true })}</Text>
        </View>
      </View>
      <Meter value={s.usedPct} marker={monthGone} color={paceFill(s.pace, p)} height={8} />
      <Text style={[type.bodySm, { color: p.inkMuted }]}>
        {hidden
          ? `${s.usedPct}% used`
          : s.remaining >= 0
            ? `${formatINR(s.remaining)} left · ${formatINR(s.dailyAllowance)}/day · heading for ${formatINR(s.projected, { compact: true })}`
            : `${formatINR(-s.remaining)} over the limit`}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  hairline: { height: StyleSheet.hairlineWidth },
  tnum: { fontVariant: ['tabular-nums'] },
  hintRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  row: { padding: layout.cardPadding, gap: space.md },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pace: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  sep: { position: 'absolute', top: 0, left: layout.cardPadding, right: 0, height: StyleSheet.hairlineWidth },
  chips: { flexDirection: 'row', gap: space.sm, paddingBottom: space.xs },
  amountBox: { borderRadius: radius.lg, padding: space.lg, gap: space.xs },
  suggest: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: space.xs, minHeight: 32 },
  footer: { flex: 1, flexDirection: 'row', gap: space.md, alignItems: 'center' },
});
