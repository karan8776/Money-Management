import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, HelperText, IconButton, Text, TextInput, useTheme } from 'react-native-paper';

import { defaultAssetClass } from '@/domain/allocation';
import { formatDate, parseDateInput, today } from '@/domain/dates';
import { parseRupeesToPaise } from '@/domain/money';
import { getGoal } from '@/repos/goals';
import { deleteValuation, investmentReturn, listValuations, recordValuation } from '@/repos/networth';
import { accountBalances } from '@/repos/reports';
import { ASSET_CLASSES, investKindInfo } from '@/seed/defaults';
import { Card, EmptyState, Money, muted, SectionTitle, useTone } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { bpToInput, formatReturn } from '@/ui/format';

export default function Investment() {
  const store = useStore();
  const theme = useTheme();
  const t = useTone();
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
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: a.name }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
          {info.label}
          {cls ? ` · ${cls}` : ''}
          {a.isPrivate ? ' · private 🔒' : ''}
        </Text>
        <Money value={b.value} variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
        <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
          {b.valuedOn
            ? `Valued on ${formatDate(b.valuedOn)}${b.value !== history[0]?.value ? ', plus money added since' : ''}`
            : 'Not valued yet: showing the amount invested'}
        </Text>
        <View style={[styles.row, { marginTop: 12, gap: 8 }]}>
          <Stat label="Invested" value={<Money value={ret.invested} compact variant="titleMedium" style={{ color: theme.colors.onPrimaryContainer }} />} />
          <Stat
            label="Gain"
            value={<Money value={ret.gain} compact showPlus variant="titleMedium" style={{ color: theme.colors.onPrimaryContainer }} />}
          />
          <Stat
            label="Return"
            value={
              <Text variant="titleMedium" style={{ color: theme.colors.onPrimaryContainer }}>
                {ret.xirr !== null ? formatReturn(ret.xirr) : ret.gainPct !== null ? `${ret.gainPct}%` : '—'}
              </Text>
            }
          />
        </View>
      </Card>

      <SectionTitle title="Update value" />
      <Card>
        <View style={{ gap: 8 }}>
          <View style={[styles.row, { gap: 8 }]}>
            <TextInput mode="outlined" label="Current value (₹)" keyboardType="decimal-pad" value={value} onChangeText={setValue} style={{ flex: 3 }} />
            <TextInput mode="outlined" label="As of" value={date} onChangeText={setDate} style={{ flex: 2 }} placeholder="YYYY-MM-DD" />
          </View>
          {error ? <HelperText type="error">{error}</HelperText> : null}
          <Text variant="bodySmall" style={muted(theme)}>
            Take it from your fund app, CAS statement, passbook or a jeweller’s rate. Money you add later (SIPs as transfers) is counted
            on top until the next update.
          </Text>
          <Button mode="contained" onPress={save} disabled={!value.trim()}>
            Save value
          </Button>
        </View>
      </Card>

      <Card padded={false}>
        {a.rateBp !== null ? <InfoRow label="Interest rate" value={`${bpToInput(a.rateBp)}% a year`} /> : null}
        {a.startDate ? <InfoRow label="Invested since" value={formatDate(a.startDate)} /> : null}
        {a.maturityDate ? (
          <InfoRow label="Matures" value={formatDate(a.maturityDate)} color={a.maturityDate <= todayISO ? t.warning : undefined} />
        ) : null}
        <InfoRow
          label="Goal"
          value={goal ? goal.name : 'None'}
          onPress={goal ? () => router.push({ pathname: '/goals/detail', params: { id: goal.id } }) : undefined}
        />
      </Card>

      <View style={[styles.row, { gap: 8, flexWrap: 'wrap' }]}>
        <Button mode="contained-tonal" icon="plus" onPress={() => router.push({ pathname: '/add', params: { kind: 'transfer', toAccountId: a.id } })}>
          Add money
        </Button>
        <Button mode="outlined" icon="format-list-bulleted" onPress={() => router.push({ pathname: '/transactions', params: { accountId: a.id } })}>
          Activity
        </Button>
        <Button mode="outlined" icon="pencil-outline" onPress={() => router.push({ pathname: '/accounts/edit', params: { id: a.id } })}>
          Edit
        </Button>
      </View>

      {history.length ? (
        <>
          <SectionTitle title="Value history" />
          <Card padded={false}>
            {history.map((v, i) => (
              <View
                key={v.id}
                style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
              >
                <Text variant="bodyMedium" style={{ flex: 1 }}>
                  {formatDate(v.date)}
                </Text>
                <Money value={v.value} variant="bodyMedium" />
                <IconButton icon="delete-outline" size={18} accessibilityLabel="Delete value" onPress={() => deleteValuation(store, v.id)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
        Return is XIRR: the yearly rate that matches every amount you put in and took out. It needs a month of history.
      </Text>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelMedium" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
        {label}
      </Text>
      {value}
    </View>
  );
}

function InfoRow({ label, value, color, onPress }: { label: string; value: string; color?: string; onPress?: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.listRow, { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
      <Text variant="bodyMedium" style={[muted(theme), { flex: 1 }]}>
        {label}
      </Text>
      <Text variant="bodyMedium" style={[{ fontWeight: '600' }, color ? { color } : null, onPress ? { color: theme.colors.primary } : null]} onPress={onPress}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
