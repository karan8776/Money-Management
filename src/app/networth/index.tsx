import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, HelperText, Text, TextInput, TouchableRipple, useTheme } from 'react-native-paper';

import { ALLOC_CLASSES, type TargetAllocation } from '@/domain/allocation';
import { formatDate, today } from '@/domain/dates';
import { formatINR } from '@/domain/money';
import { netWorthHistory, netWorthSummary, setTargetAllocation } from '@/repos/networth';
import { investKindInfo } from '@/seed/defaults';
import { NetWorthLine, StackedBar } from '@/ui/charts';
import { Card, CategoryAvatar, EmptyState, Icon, Money, muted, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { formatReturn } from '@/ui/format';

export default function NetWorth() {
  const theme = useTheme();
  const t = useTone();
  const hidden = useHideAmounts();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, 720) - 32;
  const todayISO = today();
  const sum = useQuery((s) => netWorthSummary(s, todayISO), [todayISO]);
  const history = useQuery((s) => netWorthHistory(s, todayISO, 12), [todayISO]);
  const [editingTarget, setEditingTarget] = useState(false);

  const first = history[0];
  const change = history.length > 1 ? sum.netWorth - first.value : null;
  const nonProperty = sum.investments - sum.property;

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Net worth' }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent' }}>
        <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer }}>
          Net worth
        </Text>
        <Money value={sum.netWorth} variant="displaySmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }} />
        {change !== null ? (
          <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
            {hidden ? '••••' : formatINR(change, { compact: true, showPlus: true })} since {formatDate(first.date)}
          </Text>
        ) : null}
        <View style={[styles.row, { marginTop: 12, gap: 8 }]}>
          <Stat label="You have" value={sum.assets} />
          <Stat label="You owe" value={sum.liabilities} />
        </View>
      </Card>

      {history.length > 1 ? (
        <>
          <SectionTitle title="Over time" />
          <Card>
            <NetWorthLine data={history} width={contentWidth - 32} />
            <Text variant="bodySmall" style={[muted(theme), { marginTop: 6 }]}>
              Month-end values from your accounts and investment valuations.
            </Text>
          </Card>
        </>
      ) : null}

      <SectionTitle
        title="What it’s made of"
        action={
          <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => router.push('/accounts')}>
            Accounts
          </Text>
        }
      />
      <Card padded={false}>
        <BreakdownRow icon="bank-outline" label="Bank, cash & wallets" value={sum.cash} />
        <BreakdownRow icon="chart-line" label="Investments" value={nonProperty} border />
        {sum.property ? <BreakdownRow icon="home-city-outline" label="Property" value={sum.property} border /> : null}
        <BreakdownRow icon="credit-card-outline" label="Cards & loans" value={-sum.owed} border />
      </Card>

      <SectionTitle
        title="Investments"
        action={
          <Text
            variant="labelLarge"
            style={{ color: theme.colors.primary }}
            onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'investment' } })}
          >
            Add
          </Text>
        }
      />
      {sum.holdings.length === 0 ? (
        <Card>
          <EmptyState
            icon="chart-areaspline"
            title="Track your investments"
            body="Add mutual funds, stocks, FDs, PPF, EPF, NPS, gold or property. Update their value now and then to see your returns."
            action={
              <Button mode="contained" icon="plus" onPress={() => router.push({ pathname: '/accounts/edit', params: { type: 'investment' } })}>
                Add investment
              </Button>
            }
          />
        </Card>
      ) : (
        <Card padded={false}>
          {sum.portfolio ? (
            <View style={[styles.portfolio, { borderColor: theme.colors.outlineVariant }]}>
              <MiniStat label="Invested" value={<Money value={sum.portfolio.invested} compact variant="titleSmall" />} />
              <MiniStat label="Value" value={<Money value={sum.portfolio.value} compact variant="titleSmall" />} />
              <MiniStat
                label="Gain"
                value={<Money value={sum.portfolio.gain} compact showPlus kind="auto" variant="titleSmall" />}
              />
              <MiniStat
                label="XIRR"
                value={
                  <Text variant="titleSmall" style={{ color: (sum.portfolio.xirr ?? 0) < 0 ? t.expense : undefined }}>
                    {formatReturn(sum.portfolio.xirr)}
                  </Text>
                }
              />
            </View>
          ) : null}
          {sum.holdings.map((h, i) => {
            const info = investKindInfo(h.account.investKind);
            return (
              <TouchableRipple
                key={h.account.id}
                onPress={() => router.push({ pathname: '/networth/investment', params: { id: h.account.id } })}
                style={i > 0 || sum.portfolio ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant } : undefined}
              >
                <View style={styles.listRow}>
                  <CategoryAvatar icon={info.icon} color={theme.colors.primary} size={36} />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
                      {h.account.name}
                      {h.account.isPrivate ? '  🔒' : ''}
                    </Text>
                    <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
                      {info.label}
                      {h.valuedOn ? ` · valued ${formatDate(h.valuedOn, false)}` : ' · not valued yet'}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Money value={h.value} variant="bodyLarge" style={{ fontWeight: '600' }} />
                    {h.ret.gainPct !== null && h.valuedOn ? (
                      <Text variant="labelSmall" style={{ color: h.ret.gain < 0 ? t.expense : t.income }}>
                        {h.ret.gain >= 0 ? '+' : ''}
                        {h.ret.gainPct}%
                      </Text>
                    ) : null}
                  </View>
                </View>
              </TouchableRipple>
            );
          })}
        </Card>
      )}

      {sum.maturing.length ? (
        <>
          <SectionTitle title="Maturing soon" />
          <Card padded={false}>
            {sum.maturing.map((m, i) => (
              <View
                key={m.account.id}
                style={[styles.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}
              >
                <Icon name="calendar-clock" color={t.warning} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
                    {m.account.name}
                  </Text>
                  <Text variant="bodySmall" style={muted(theme)}>
                    {formatDate(m.date)} · {m.daysLeft === 0 ? 'today' : `in ${m.daysLeft} days`}. Decide where it goes next.
                  </Text>
                </View>
                <Money value={m.value} variant="bodyMedium" />
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {sum.allocation.total > 0 ? (
        <>
          <SectionTitle
            title="Asset allocation"
            action={
              <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={() => setEditingTarget((v) => !v)}>
                {editingTarget ? 'Close' : 'Target'}
              </Text>
            }
          />
          <Card>
            <View style={{ gap: 12 }}>
              <StackedBar parts={sum.allocation.rows.map((r) => ({ value: r.value, color: r.color }))} />
              {sum.allocation.rows.map((r) => (
                <View key={r.cls} style={[styles.row, { gap: 10 }]}>
                  <View style={[styles.dot, { backgroundColor: r.color }]} />
                  <Text variant="bodyMedium" style={{ flex: 1 }}>
                    {r.label}
                  </Text>
                  <Text variant="bodySmall" style={[muted(theme), { textAlign: 'right' }]} numberOfLines={1}>
                    {r.pct}% <Text variant="bodySmall" style={{ opacity: 0.7 }}>/ {r.targetPct}%</Text>
                  </Text>
                  <Money value={r.value} compact variant="bodyMedium" style={{ width: 70, textAlign: 'right' }} />
                </View>
              ))}
              {sum.allocation.hints.map((h) => (
                <View key={h} style={[styles.hint, { backgroundColor: `${t.warning}1A` }]}>
                  <Icon name="scale-balance" color={t.warning} size={20} />
                  <Text variant="bodySmall" style={{ flex: 1 }}>
                    {hidden ? h.replace(/₹[\d.,]+[KLCr]*/g, '₹ ••••') : h}
                  </Text>
                </View>
              ))}
              {editingTarget ? <TargetEditor initial={sum.target} onDone={() => setEditingTarget(false)} /> : null}
              <Text variant="bodySmall" style={muted(theme)}>
                Now / target. Investments only; property is left out. Set each investment’s class in its details.
              </Text>
            </View>
          </Card>
        </>
      ) : null}

      <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center', marginTop: 8 }]}>
        Values are what you enter; nothing is fetched online. General guidance, not investment advice.
      </Text>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelMedium" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
        {label}
      </Text>
      <Money value={value} compact variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onPrimaryContainer }} />
    </View>
  );
}

function MiniStat({ label, value }: { label: string; value: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text variant="labelSmall" style={muted(theme)}>
        {label}
      </Text>
      {value}
    </View>
  );
}

function BreakdownRow({ icon, label, value, border }: { icon: string; label: string; value: number; border?: boolean }) {
  const theme = useTheme();
  return (
    <View style={[styles.listRow, border && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
      <Icon name={icon} color={theme.colors.onSurfaceVariant} />
      <Text variant="bodyMedium" style={{ flex: 1 }}>
        {label}
      </Text>
      <Money value={value} kind={value < 0 ? 'expense' : undefined} variant="bodyMedium" style={{ fontWeight: '600' }} />
    </View>
  );
}

function TargetEditor({ initial, onDone }: { initial: TargetAllocation; onDone: () => void }) {
  const store = useStore();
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
    <View style={{ gap: 8 }}>
      <Text variant="labelLarge">Target mix (%)</Text>
      <View style={[styles.row, { gap: 8 }]}>
        {ALLOC_CLASSES.map((c) => (
          <TextInput
            key={c.cls}
            mode="outlined"
            dense
            label={c.label}
            keyboardType="number-pad"
            value={vals[c.cls]}
            onChangeText={(v) => setVals((p) => ({ ...p, [c.cls]: v.replace(/\D/g, '') }))}
            style={{ flex: 1 }}
          />
        ))}
      </View>
      {error ? <HelperText type="error">{error}</HelperText> : null}
      <Text variant="bodySmall" style={{ opacity: 0.7 }}>
        A common rule of thumb: equity % ≈ 100 − your age, less for goals under 5 years away.
      </Text>
      <Button mode="contained-tonal" onPress={save}>
        Save target
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  portfolio: { flexDirection: 'row', gap: 8, padding: 16 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  hint: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: 12, alignItems: 'flex-start' },
});
