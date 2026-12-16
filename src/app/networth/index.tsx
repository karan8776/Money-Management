import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ALLOC_CLASSES, type TargetAllocation } from '@/domain/allocation';
import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { netWorthHistory, netWorthSummary, setTargetAllocation } from '@/repos/networth';
import { investKindInfo } from '@/seed/defaults';
import { NetWorthLine, StackedBar } from '@/ui/charts';
import { CategoryAvatar, EmptyState, Money } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatReturn } from '@/ui/format';
import { Button, Callout, Field, HeroCard, Hint, ListGroup, ListRow, Overline, Section, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function NetWorth() {
  const p = useTokens();
  const hidden = useHideAmounts();
  const todayISO = today();
  const sum = useQuery((s) => netWorthSummary(s, todayISO), [todayISO]);
  const history = useQuery((s) => netWorthHistory(s, todayISO, 12), [todayISO]);
  const [editingTarget, setEditingTarget] = useState(false);

  const first = history[0];
  const change = history.length > 1 ? sum.netWorth - first.value : null;
  const nonProperty = sum.investments - sum.property;
  const accent = p.mode === 'dark' ? p.lime : p.link;
  const addInvestment = () => router.push({ pathname: '/accounts/edit', params: { type: 'investment' } });

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Net worth' }} />
      <HeroCard>
        <Overline color={dark.inkMuted}>Net worth</Overline>
        <Money value={sum.netWorth} hero style={{ color: dark.ink, fontSize: 40 }} />
        {change !== null ? (
          <Text style={[type.bodySm, { color: change < 0 ? dark.negative : dark.positive }]}>
            {hidden ? '••••' : formatINR(change, { compact: true, showPlus: true })} since {formatDate(first.date)}
          </Text>
        ) : null}
        <StatGroup style={{ marginTop: space.lg }}>
          <StatTile label="You have" amount={sum.assets} compact />
          <StatTile label="You owe" amount={sum.liabilities} compact />
        </StatGroup>
      </HeroCard>

      {history.length > 1 ? (
        <Section title="Over time" footnote="Month-end values from your accounts and investment valuations.">
          <NetWorthLine data={history} />
        </Section>
      ) : null}

      <ListGroup title="What it’s made of">
        <BreakdownRow icon="bank-outline" label="Bank, cash & wallets" value={sum.cash} />
        <BreakdownRow icon="chart-line" label="Investments" value={nonProperty} />
        {sum.property ? <BreakdownRow icon="home-city-outline" label="Property" value={sum.property} /> : null}
        <BreakdownRow icon="credit-card-outline" label="Cards & loans" value={-sum.owed} />
        <ListRow icon="wallet-outline" title="All accounts" onPress={() => router.push('/accounts')} />
      </ListGroup>

      {sum.holdings.length === 0 ? (
        <Section title="Investments">
          <EmptyState
            icon="chart-areaspline"
            title="Track your investments"
            body="Add mutual funds, stocks, FDs, PPF, EPF, NPS, gold or property. Update their value now and then to see your returns."
            action={
              <View style={{ gap: space.sm, alignSelf: 'stretch' }}>
                <Button mode="contained" icon="plus" onPress={addInvestment}>
                  Add investment
                </Button>
                <Button mode="tonal" icon="file-chart-outline" onPress={() => router.push('/import/cas')}>
                  Import mutual funds (CAS)
                </Button>
              </View>
            }
          />
        </Section>
      ) : (
        <ListGroup title="Investments">
          {sum.portfolio ? (
            <StatGroup style={styles.portfolio}>
              <StatTile label="Put in" amount={sum.portfolio.invested} compact />
              <StatTile label="Value" amount={sum.portfolio.value} compact />
              <StatTile label="Gain" amount={sum.portfolio.gain} kind="auto" compact />
              <StatTile
                label="XIRR"
                value={
                  <Text style={[type.stat, { fontSize: 17, color: (sum.portfolio.xirr ?? 0) < 0 ? p.negative : p.ink }]}>
                    {formatReturn(sum.portfolio.xirr)}
                  </Text>
                }
                compact
              />
            </StatGroup>
          ) : null}
          {sum.holdings.map((h) => {
            const info = investKindInfo(h.account.investKind);
            return (
              <ListRow
                key={h.account.id}
                left={<CategoryAvatar icon={info.icon} color={accent} size={36} />}
                title={`${h.account.name}${h.account.isPrivate ? '  🔒' : ''}`}
                description={`${info.label}${h.valuedOn ? ` · valued ${formatDate(h.valuedOn, false)}` : ' · not valued yet'}`}
                right={
                  <View style={{ alignItems: 'flex-end' }}>
                    <Money value={h.value} style={[type.amount, { color: p.ink }]} />
                    {h.ret.gainPct !== null && h.valuedOn ? (
                      <Text style={[type.bodySm, { color: h.ret.gain < 0 ? p.negative : p.positive }]}>
                        {h.ret.gain >= 0 ? '+' : ''}
                        {h.ret.gainPct}%
                      </Text>
                    ) : null}
                  </View>
                }
                chevron
                onPress={() => router.push({ pathname: '/networth/investment', params: { id: h.account.id } })}
              />
            );
          })}
          <ListRow icon="plus" title="Add investment" onPress={addInvestment} />
          <ListRow icon="file-chart-outline" title="Import mutual funds" description="Update values from a CAMS / KFintech CAS" onPress={() => router.push('/import/cas')} />
        </ListGroup>
      )}

      {sum.maturing.length ? (
        <ListGroup title="Maturing soon">
          {sum.maturing.map((m) => (
            <ListRow
              key={m.account.id}
              icon="calendar-clock"
              iconColor={p.warning}
              title={m.account.name}
              description={`${formatDate(m.date)} · ${m.daysLeft === 0 ? 'today' : `in ${m.daysLeft} days`}. Decide where it goes next.`}
              right={<Money value={m.value} style={[type.amount, { color: p.ink }]} />}
            />
          ))}
        </ListGroup>
      ) : null}

      {sum.allocation.total > 0 ? (
        <Section
          title="Asset allocation"
          footnote="Now / target. Investments only; property is left out. Set each investment’s class in its details."
        >
          <StackedBar parts={sum.allocation.rows.map((r) => ({ value: r.value, color: r.color }))} />
          {sum.allocation.rows.map((r) => (
            <View key={r.cls} style={[styles.row, { gap: space.md }]}>
              <View style={[styles.dot, { backgroundColor: r.color }]} />
              <Text style={[type.body, { color: p.ink, flex: 1 }]}>{r.label}</Text>
              <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'right' }]} numberOfLines={1}>
                {r.pct}% <Text style={{ color: p.inkFaint }}>/ {r.targetPct}%</Text>
              </Text>
              <Money value={r.value} compact style={[type.amount, { width: 76, textAlign: 'right', color: p.ink }]} />
            </View>
          ))}
          {sum.allocation.hints.map((h) => (
            <Callout key={h} tone="warning" icon="scale-balance" title="Rebalance" body={hidden ? h.replace(/₹[\d.,]+[KLCr]*/g, '₹ ••••') : h} />
          ))}
          {editingTarget ? (
            <TargetEditor initial={sum.target} onDone={() => setEditingTarget(false)} />
          ) : (
            <Button mode="tonal" icon="target" onPress={() => setEditingTarget(true)}>
              Set target mix
            </Button>
          )}
        </Section>
      ) : null}

      <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
        Values are what you enter; nothing is fetched online. General guidance, not investment advice.
      </Text>
    </ScrollView>
  );
}

function BreakdownRow({ icon, label, value }: { icon: string; label: string; value: number }) {
  const p = useTokens();
  return (
    <ListRow
      icon={icon}
      title={label}
      right={<Money value={value} kind={value < 0 ? 'expense' : undefined} style={[type.amount, value < 0 ? null : { color: p.ink }]} />}
    />
  );
}

function TargetEditor({ initial, onDone }: { initial: TargetAllocation; onDone: () => void }) {
  const store = useStore();
  const p = useTokens();
  const [vals, setVals] = useState<Record<string, string>>({
    equity: String(initial.equity),
    debt: String(initial.debt),
    gold: String(initial.gold),
  });
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    try {
      const n = (k: string) => Number(vals[k] || '0');
      setTargetAllocation(store, { equity: n('equity'), debt: n('debt'), gold: n('gold') });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <View style={[styles.editor, { borderColor: p.hairline }]}>
      <Text style={[type.label, { color: p.inkMuted }]}>Target mix (%)</Text>
      <View style={[styles.row, { gap: space.sm }]}>
        {ALLOC_CLASSES.map((c) => (
          <Field
            key={c.cls}
            dense
            label={c.label}
            keyboardType="number-pad"
            value={vals[c.cls]}
            onChangeText={(v) => setVals((x) => ({ ...x, [c.cls]: v.replace(/\D/g, '') }))}
            style={{ flex: 1 }}
          />
        ))}
      </View>
      <Hint error>{error}</Hint>
      <Hint>A common rule of thumb: equity % ≈ 100 − your age, less for goals under 5 years away.</Hint>
      <View style={[styles.row, { gap: space.sm, justifyContent: 'flex-end' }]}>
        <Button onPress={onDone}>Cancel</Button>
        <Button mode="contained" icon="check" onPress={save}>
          Save target
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  portfolio: { padding: space.lg },
  dot: { width: 10, height: 10, borderRadius: 5 },
  editor: { gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
});
