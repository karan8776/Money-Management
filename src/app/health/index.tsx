import { router, Stack, type Href } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import type { HealthArea, HealthAreaKey } from '@/domain/health';
import { healthReport } from '@/repos/health';
import { Card, EmptyState, Icon, muted, ProgressBar, SectionTitle } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { maskAmounts } from '@/ui/format';
import { BAND_LABEL, ScoreRing, useHealthColor } from '@/ui/score-ring';

/** Where to go to improve each area. */
const AREA_LINK: Record<HealthAreaKey, { label: string; href: Href }> = {
  savings: { label: 'Budgets', href: '/budgets' },
  emergency: { label: 'Goals', href: '/goals' },
  debt: { label: 'Debt planner', href: '/debts' },
  insurance: { label: 'Insurance', href: '/insurance' },
  investing: { label: 'Investments', href: '/networth' },
};

const BAND_TEXT = {
  excellent: 'Your money is in great shape. Keep reviewing it once a year.',
  good: 'A solid base. One or two areas below can take it further.',
  fair: 'Some basics need attention. Start with the step below.',
  poor: 'Several basics are missing. Fix them one at a time, starting below.',
} as const;

export default function FinancialHealth() {
  const theme = useTheme();
  const hidden = useHideAmounts();
  const color = useHealthColor();
  const r = useQuery((s) => healthReport(s, today()));
  const focus = r.areas.find((a) => a.key === r.focus);
  const unknown = r.areas.filter((a) => a.status === 'unknown');

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Financial health' }} />

      {r.score === null ? (
        <Card>
          <EmptyState
            icon="heart-pulse"
            title="Not enough to score yet"
            body="Record a month of income and spending, and add your bank accounts. The score then checks savings, emergency money, loans, insurance and investing."
            action={
              <Button mode="contained" icon="plus" onPress={() => router.push('/add')}>
                Add a transaction
              </Button>
            }
          />
        </Card>
      ) : (
        <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 12 }}>
          <View style={[styles.row, { gap: 16 }]}>
            <ScoreRing
              score={r.score}
              color={color(r.band)}
              track={`${theme.colors.onPrimaryContainer}22`}
              textColor={theme.colors.onPrimaryContainer}
              caption="out of 100"
            />
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="headlineSmall" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }}>
                {BAND_LABEL[r.band!]}
              </Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
                {BAND_TEXT[r.band!]}
              </Text>
            </View>
          </View>
          <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.85 }}>
            {r.basis === 'current'
              ? 'Based on this month so far. It settles once a full month is recorded.'
              : `Based on the last ${r.input.months === 1 ? 'month' : `${r.input.months} months`} and today’s balances.`}
            {unknown.length ? ` ${unknown.map((a) => a.label).join(' and ')} not scored yet.` : ''}
          </Text>
        </Card>
      )}

      {focus ? (
        <Card style={{ gap: 8, borderColor: color(focus.status), borderWidth: 1 }}>
          <View style={[styles.row, { gap: 8 }]}>
            <Icon name="flag-checkered" color={color(focus.status)} size={20} />
            <Text variant="titleSmall" style={{ fontWeight: '700' }}>
              Your next step: {focus.label.toLowerCase()}
            </Text>
          </View>
          <Text variant="bodyMedium">{maskAmounts(focus.action, hidden)}</Text>
          <Button mode="contained-tonal" style={{ alignSelf: 'flex-start' }} onPress={() => router.push(AREA_LINK[focus.key].href)}>
            {`Open ${AREA_LINK[focus.key].label}`}
          </Button>
        </Card>
      ) : null}

      <SectionTitle title="How it’s worked out" />
      <Card padded={false}>
        {r.areas.map((a, i) => (
          <AreaRow key={a.key} area={a} first={i === 0} hidden={hidden} />
        ))}
      </Card>

      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4 }]}>
        Each area is scored 0–100 and weighted: savings rate 25%, emergency fund 20%, loans & EMIs 20%, insurance 20%, investing 15%. Areas
        without enough data are left out. Targets: keep 20–30% of income, 6 months of expenses in cash, EMIs under 30% of income, term cover of
        10× yearly income plus loans, health cover of ₹5 lakh a person (₹10 lakh at least), and invest 15–20% of income. This is general
        guidance, not financial advice.
      </Text>
    </ScrollView>
  );
}

function AreaRow({ area, first, hidden }: { area: HealthArea; first: boolean; hidden: boolean }) {
  const theme = useTheme();
  const color = useHealthColor()(area.status);
  return (
    <TouchableRipple onPress={() => router.push(AREA_LINK[area.key].href)}>
      <View style={[styles.area, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
        <View style={[styles.row, { gap: 12 }]}>
          <View style={[styles.areaIcon, { backgroundColor: `${color}1F` }]}>
            <Icon name={area.icon} color={color} size={20} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
              {area.label}
            </Text>
            <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
              {maskAmounts(area.value, hidden)} · {area.weight}% of score
            </Text>
          </View>
          <Text variant="titleMedium" style={{ fontWeight: '800', color, fontVariant: ['tabular-nums'] }}>
            {area.score === null ? '—' : area.score}
          </Text>
        </View>
        {area.score !== null ? <ProgressBar value={area.score} color={color} /> : null}
        <Text variant="bodyMedium" style={muted(theme)}>
          {maskAmounts(area.detail, hidden)}
        </Text>
        {area.action ? (
          <View style={[styles.row, { gap: 6, alignItems: 'flex-start' }]}>
            <Icon name="arrow-right-circle-outline" size={18} color={theme.colors.primary} />
            <Text variant="bodyMedium" style={{ flex: 1 }}>
              {maskAmounts(area.action, hidden)}
            </Text>
          </View>
        ) : null}
      </View>
    </TouchableRipple>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  area: { padding: 16, gap: 8 },
  areaIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
