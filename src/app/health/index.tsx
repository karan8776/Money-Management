import { router, Stack, type Href } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import type { HealthArea, HealthAreaKey, HealthBand } from '@/domain/health';
import { healthReport } from '@/repos/health';
import { EmptyState, Icon, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery } from '@/ui/data';
import { Button, Callout, type CalloutTone, HeroCard, ListGroup, Overline, Pressable, Section, wash } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { alpha, dark, layout, space, type } from '@/ui/tokens';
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

/** Band colors inside the hero, which is always dark. */
const HERO_BAND: Record<HealthBand, string> = { excellent: dark.positive, good: dark.positive, fair: dark.warning, poor: dark.negative };
const FOCUS_TONE: Record<string, CalloutTone> = { poor: 'danger', ok: 'warning', good: 'success' };

export default function FinancialHealth() {
  const p = useTokens();
  const hidden = useHideAmounts();
  const r = useQuery((s) => healthReport(s, today()));
  const focus = r.areas.find((a) => a.key === r.focus);
  const unknown = r.areas.filter((a) => a.status === 'unknown');

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Financial health' }} />

      {r.score === null ? (
        <Section>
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
        </Section>
      ) : (
        <HeroCard>
          <View style={{ gap: space.lg }}>
            <View style={[styles.row, { gap: space.lg }]}>
              <ScoreRing score={r.score} color={HERO_BAND[r.band!]} track={alpha(dark.ink, 0.14)} textColor={dark.ink} caption="out of 100" />
              <View style={{ flex: 1, gap: space.xs }}>
                <Overline color={dark.inkMuted}>Financial health</Overline>
                <Text style={[type.headline, { color: dark.ink }]}>{BAND_LABEL[r.band!]}</Text>
                <Text style={[type.bodySm, { color: dark.inkMuted }]}>{BAND_TEXT[r.band!]}</Text>
              </View>
            </View>
            <Text style={[type.bodySm, { color: dark.inkMuted }]}>
              {r.basis === 'current'
                ? 'Based on this month so far. It settles once a full month is recorded.'
                : `Based on the last ${r.input.months === 1 ? 'month' : `${r.input.months} months`} and today’s balances.`}
              {unknown.length ? ` ${unknown.map((a) => a.label).join(' and ')} not scored yet.` : ''}
            </Text>
          </View>
        </HeroCard>
      )}

      {focus ? (
        <Callout
          tone={FOCUS_TONE[focus.status] ?? 'brand'}
          icon="flag-checkered"
          title={`Your next step: ${focus.label.toLowerCase()}`}
          body={maskAmounts(focus.action, hidden)}
          actions={
            <Button mode="tonal" icon="arrow-right" onPress={() => router.push(AREA_LINK[focus.key].href)}>
              {`Open ${AREA_LINK[focus.key].label}`}
            </Button>
          }
        />
      ) : null}

      <ListGroup title="How it’s worked out">
        {r.areas.map((a) => (
          <AreaRow key={a.key} area={a} hidden={hidden} />
        ))}
      </ListGroup>

      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        Each area is scored 0–100 and weighted: savings rate 25%, emergency fund 20%, loans & EMIs 20%, insurance 20%, investing 15%. Areas without
        enough data are left out. Targets: keep 20–30% of income, 6 months of expenses in cash, EMIs under 30% of income, term cover of 10× yearly
        income plus loans, health cover of ₹5 lakh a person (₹10 lakh at least), and invest 15–20% of income. This is general guidance, not financial
        advice.
      </Text>
    </ScrollView>
  );
}

function AreaRow({ area, hidden }: { area: HealthArea; hidden: boolean }) {
  const p = useTokens();
  const color = useHealthColor()(area.status);
  return (
    <Pressable onPress={() => router.push(AREA_LINK[area.key].href)} scaleTo={0.985} style={styles.area} accessibilityRole="button">
      <View style={[styles.row, { gap: 14 }]}>
        <View style={[styles.areaIcon, { backgroundColor: wash(color, p.mode) }]}>
          <Icon name={area.icon} color={color} size={20} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{area.label}</Text>
          <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
            {maskAmounts(area.value, hidden)} · {area.weight}% of score
          </Text>
        </View>
        <Text style={[type.stat, { fontSize: 20, color, fontVariant: ['tabular-nums'] }]}>{area.score === null ? '—' : area.score}</Text>
      </View>
      <View style={{ paddingLeft: 50, gap: space.sm }}>
        {area.score !== null ? <ProgressBar value={area.score} color={color} height={6} /> : null}
        <Text style={[type.bodySm, { color: p.inkMuted }]}>{maskAmounts(area.detail, hidden)}</Text>
        {area.action ? (
          <View style={[styles.row, { gap: 6, alignItems: 'flex-start' }]}>
            <Icon name="arrow-right-circle-outline" size={18} color={p.mode === 'dark' ? p.lime : p.link} />
            <Text style={[type.bodySm, { flex: 1, color: p.ink }]}>{maskAmounts(area.action, hidden)}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  area: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  areaIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
