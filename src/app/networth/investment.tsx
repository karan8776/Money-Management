import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { defaultAssetClass } from '@/domain/allocation';
import { formatDate, parseDateInput, today } from '@/domain/dates';
import { parseRupeesToPaise } from '@/domain/money';
import { getGoal } from '@/repos/goals';
import { deleteValuation, investmentReturn, listValuations, recordValuation } from '@/repos/networth';
import { accountBalances } from '@/repos/reports';
import { ASSET_CLASSES, investKindInfo } from '@/seed/defaults';
import { EmptyState, Money } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { bpToInput, formatReturn } from '@/ui/format';
import { Button, Field, HeroCard, Hint, IconButton, ListGroup, ListRow, Overline, Section, StatGroup, StatTile } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, space, type } from '@/ui/tokens';

export default function Investment() {
  const store = useStore();
  const p = useTokens();
  const { id } = useLocalSearchParams<{ id: string }>();
  const todayISO = today();
  const b = useQuery((s) => accountBalances(s).find((x) => x.account.id === id), [id]);
  const ret = useQuery((s) => (b ? investmentReturn(s, b, todayISO) : null), [b, todayISO]);
  const history = useQuery((s) => listValuations(s, id), [id]);
  const goal = useQuery((s) => (b?.account.goalId ? getGoal(s, b.account.goalId) : undefined), [b?.account.goalId]);

  const [value, setValue] = useState('');
  const [date, setDate] = useState(todayISO);
  const [error, setError] = useState<string | null>(null);

  if (!b || !ret) return <EmptyState icon="alert-circle-outline" title="Investment not found" />;
  const a = b.account;
  const info = investKindInfo(a.investKind);
  const cls = ASSET_CLASSES.find((c) => c.cls === (a.assetClass ?? defaultAssetClass(a.investKind)))?.label;

  function save() {
    const paise = parseRupeesToPaise(value);
    const d = parseDateInput(date);
    if (paise === null) return setError('Enter the current value.');
    if (!d) return setError('Enter the date as YYYY-MM-DD.');
    if (d > todayISO) return setError('The date can’t be in the future.');
    try {
      recordValuation(store, a.id, d, paise);
      setValue('');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen
        options={{
          title: a.name,
          headerRight: () => (
            <IconButton
              icon="pencil-outline"
              accessibilityLabel="Edit investment"
              onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })}
            />
          ),
        }}
      />
      <HeroCard>
        <Overline color={dark.inkMuted}>{`${info.label}${cls ? ` · ${cls}` : ''}${a.isPrivate ? ' · private' : ''}`}</Overline>
        <Money value={b.value} hero style={{ color: dark.ink, fontSize: 40 }} />
        <Text style={[type.bodySm, { color: dark.inkMuted }]}>
          {b.valuedOn
            ? `Valued on ${formatDate(b.valuedOn)}${b.value !== history[0]?.value ? ', plus money added since' : ''}`
            : 'Not valued yet: showing the amount invested'}
        </Text>
        <StatGroup style={{ marginTop: space.lg }}>
          <StatTile label="Invested" amount={ret.invested} compact />
          <StatTile label="Gain" amount={ret.gain} kind="auto" compact />
          <StatTile label="Return" value={ret.xirr !== null ? formatReturn(ret.xirr) : ret.gainPct !== null ? `${ret.gainPct}%` : '—'} compact />
        </StatGroup>
      </HeroCard>

      <View style={[styles.row, { gap: space.sm }]}>
        <Button
          mode="contained"
          icon="plus"
          style={styles.grow}
          onPress={() => router.push({ pathname: '/add', params: { kind: 'transfer', toAccountId: a.id } })}
        >
          Add money
        </Button>
        <Button
          mode="tonal"
          icon="format-list-bulleted"
          style={styles.grow}
          onPress={() => router.push({ pathname: '/transactions', params: { accountId: a.id } })}
        >
          Activity
        </Button>
      </View>

      <Section
        title="Update value"
        footnote={
          a.investKind === 'mutual_fund'
            ? 'Take it from your fund app, or import a CAS from CAMS / KFintech (More → Import mutual funds) to update every fund at once. Money you add later (SIPs as transfers) is counted on top until the next update.'
            : 'Take it from your fund app, passbook or a jeweller’s rate. Money you add later (SIPs as transfers) is counted on top until the next update.'
        }
      >
        <View style={[styles.row, { gap: space.sm }]}>
          <Field label="Current value (₹)" keyboardType="decimal-pad" value={value} onChangeText={setValue} style={{ flex: 3 }} />
          <Field label="As of" value={date} onChangeText={setDate} style={{ flex: 2 }} placeholder="YYYY-MM-DD" />
        </View>
        <Hint error>{error}</Hint>
        <Button mode="contained" icon="check" onPress={save} disabled={!value.trim()} style={styles.stretch}>
          Save value
        </Button>
      </Section>

      <ListGroup title="Details" inset={space.lg}>
        {a.rateBp !== null ? <ListRow title="Interest rate" value={`${bpToInput(a.rateBp)}% a year`} /> : null}
        {a.startDate ? <ListRow title="Invested since" value={formatDate(a.startDate)} /> : null}
        {a.maturityDate ? (
          <ListRow
            title="Matures"
            right={<Text style={[type.body, { color: a.maturityDate <= todayISO ? p.warning : p.inkMuted }]}>{formatDate(a.maturityDate)}</Text>}
          />
        ) : null}
        <ListRow
          title="Goal"
          value={goal ? goal.name : 'None'}
          chevron={!!goal}
          onPress={goal ? () => router.push({ pathname: '/goals/detail', params: { id: goal.id } }) : undefined}
        />
      </ListGroup>

      {history.length ? (
        <ListGroup title="Value history" inset={space.lg}>
          {history.map((v) => (
            <ListRow
              key={v.id}
              title={formatDate(v.date)}
              right={
                <View style={[styles.row, { gap: space.xs }]}>
                  <Money value={v.value} style={[type.amount, { color: p.ink }]} />
                  <IconButton icon="delete-outline" size={18} accessibilityLabel="Delete value" onPress={() => deleteValuation(store, v.id)} />
                </View>
              }
            />
          ))}
        </ListGroup>
      ) : null}
      <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
        Return is XIRR: the yearly rate that matches every amount you put in and took out. It needs a month of history.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flexGrow: 1, flexBasis: 0, alignSelf: 'auto' },
  stretch: { alignSelf: 'stretch' },
});
