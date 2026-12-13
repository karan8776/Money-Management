import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TouchableRipple, useTheme } from 'react-native-paper';

import type { Policy } from '@/db/schema';
import { formatDate, today } from '@/domain/dates';
import { nextPremiumDue } from '@/domain/insurance';
import { formatINR } from '@/domain/money';
import { healthReport } from '@/repos/health';
import { coverSummary, insuranceChecked, markInsuranceChecked } from '@/repos/insurance';
import { listMembers } from '@/repos/setup';
import { policyKindInfo, PREMIUM_FREQUENCIES } from '@/seed/defaults';
import { Note } from '@/ui/calc-kit';
import { Card, CategoryAvatar, EmptyState, Icon, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';

export default function Insurance() {
  const theme = useTheme();
  const store = useStore();
  const t = useTone();
  const hidden = useHideAmounts();
  const todayISO = today();
  const cover = useQuery((s) => coverSummary(s, todayISO), [todayISO]);
  const rec = useQuery((s) => healthReport(s, todayISO).recommended, [todayISO]);
  const checked = useQuery(insuranceChecked);
  const members = useQuery(listMembers);
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p, { compact: true }));
  const add = () => router.push('/insurance/edit');

  if (!cover.active.length && !cover.lapsed.length) {
    return (
      <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
        <Stack.Screen options={{ title: 'Insurance' }} />
        <Card>
          <EmptyState
            icon="shield-account-outline"
            title="Is the family protected?"
            body={`Add your term, health and other policies to see if the cover is enough, and get a reminder before each premium is due.${
              rec.lifeCover ? ` For your income, aim for about ${inr(rec.lifeCover)} of term cover and ${inr(rec.healthCover)} of health cover.` : ''
            }`}
            action={
              <View style={{ gap: 8, alignSelf: 'stretch' }}>
                <Button mode="contained" icon="plus" onPress={add}>
                  Add a policy
                </Button>
                {checked ? (
                  <Text variant="bodySmall" style={[muted(theme), { textAlign: 'center' }]}>
                    Marked as no insurance. The health score counts it as no cover.
                  </Text>
                ) : (
                  <Button onPress={() => markInsuranceChecked(store)}>We don’t have any insurance</Button>
                )}
              </View>
            }
          />
        </Card>
      </ScrollView>
    );
  }

  const lifePct = rec.lifeCover ? Math.min(100, Math.round((cover.lifeCover / rec.lifeCover) * 100)) : null;
  const healthPct = Math.min(100, Math.round((cover.healthCover / rec.healthCover) * 100));
  const tone = (p: number) => (p >= 100 ? t.income : p >= 50 ? t.warning : t.expense);
  const employerOnly = cover.healthCover > 0 && cover.employerHealthCover >= cover.healthCover;
  const memberName = (id: string | null) => (id ? members.find((m) => m.id === id)?.name : undefined);
  const byKind = new Map<string, Policy[]>();
  for (const p of cover.active) byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), p]);
  const earnersWithout = members.filter((m) => !cover.lifeByMember.get(m.id));

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Insurance' }} />
      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 14 }}>
        <CoverBar
          label="Life cover (term + life)"
          have={inr(cover.lifeCover)}
          need={rec.lifeCover ? inr(rec.lifeCover) : null}
          pct={lifePct}
          color={lifePct === null ? theme.colors.primary : tone(lifePct)}
        />
        <CoverBar label="Health cover" have={inr(cover.healthCover)} need={inr(rec.healthCover)} pct={healthPct} color={tone(healthPct)} />
        <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
          {`Premiums: ${inr(cover.yearlyPremiums)} a year.`}
          {rec.lifeCover ? ' Recommended life cover is 10× yearly income plus what you owe on loans.' : ' Record your income to see the life cover you need.'}
        </Text>
      </Card>

      {employerOnly ? (
        <Note icon="briefcase-outline">
          All your health cover comes from an employer. It ends if you change or lose the job, often when you need it most. Buy a family floater of
          your own as well.
        </Note>
      ) : null}
      {cover.lowCoverLife.length ? (
        <Note icon="alert-outline">
          {`${cover.lowCoverLife.map((p) => p.name).join(', ')}: the cover is less than 10× the yearly premium. Plans like these mix insurance with saving and usually return 4–6%. A term plan gives far more cover for the money. Talk to an adviser before stopping one: surrendering early can cost a lot.`}
        </Note>
      ) : null}
      {members.length > 1 && cover.lifeCover > 0 && earnersWithout.length && earnersWithout.length < members.length ? (
        <Note icon="account-alert-outline">
          {`No term cover is set for ${earnersWithout.map((m) => m.name).join(' or ')}. Anyone who earns needs cover for their own income.`}
        </Note>
      ) : null}

      <SectionTitle
        title="Policies"
        action={
          <Text variant="labelLarge" style={{ color: theme.colors.primary }} onPress={add}>
            Add policy
          </Text>
        }
      />
      <Card padded={false}>
        {[...byKind.values()].flat().map((p, i) => (
          <PolicyRow key={p.id} p={p} first={i === 0} member={memberName(p.memberId)} inr={inr} todayISO={todayISO} />
        ))}
        {!cover.active.length ? (
          <Text variant="bodyMedium" style={[muted(theme), { padding: 16 }]}>
            No policy is in force.
          </Text>
        ) : null}
      </Card>

      {cover.lapsed.length ? (
        <>
          <SectionTitle title="Ended" />
          <Card padded={false}>
            {cover.lapsed.map((p, i) => (
              <PolicyRow key={p.id} p={p} first={i === 0} member={memberName(p.memberId)} inr={inr} todayISO={todayISO} />
            ))}
          </Card>
        </>
      ) : null}
      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4 }]}>
        Premiums are not recorded as spending automatically. Add a recurring item for each one (category “Insurance”) to track them in your budget.
      </Text>
    </ScrollView>
  );
}

function CoverBar({ label, have, need, pct, color }: { label: string; have: string; need: string | null; pct: number | null; color: string }) {
  const theme = useTheme();
  const on = theme.colors.onPrimaryContainer;
  return (
    <View style={{ gap: 6 }}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text variant="labelLarge" style={{ color: on }}>
          {label}
        </Text>
        {pct !== null ? (
          <Text variant="labelLarge" style={{ color: on, fontWeight: '700' }}>
            {pct}%
          </Text>
        ) : null}
      </View>
      <Text variant="titleLarge" style={{ color: on, fontWeight: '800' }}>
        {have}
        {need ? (
          <Text variant="bodyMedium" style={{ color: on }}>
            {`  of ${need} recommended`}
          </Text>
        ) : null}
      </Text>
      {pct !== null ? <ProgressBar value={pct} color={color} track={`${on}22`} /> : null}
    </View>
  );
}

function PolicyRow({
  p,
  first,
  member,
  inr,
  todayISO,
}: {
  p: Policy;
  first: boolean;
  member?: string;
  inr: (n: number) => string;
  todayISO: string;
}) {
  const theme = useTheme();
  const info = policyKindInfo(p.kind);
  const due = nextPremiumDue(p, todayISO);
  const per = PREMIUM_FREQUENCIES.find((f) => f.value === p.frequency)?.per ?? '';
  const sub = [info.label, member ?? (p.kind === 'health' ? 'Family' : null), p.employer ? 'Employer' : null, p.insurer].filter(Boolean).join(' · ');
  return (
    <TouchableRipple onPress={() => router.push({ pathname: '/insurance/edit', params: { id: p.id } })}>
      <View style={[styles.listRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
        <CategoryAvatar icon={info.icon} color={info.color} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyLarge" style={{ fontWeight: '600' }} numberOfLines={1}>
            {p.name}
          </Text>
          <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
            {sub}
          </Text>
          {due || p.premium ? (
            <Text variant="bodySmall" style={muted(theme)} numberOfLines={1}>
              {[p.premium ? `${inr(p.premium)} ${per}` : null, due ? `next due ${formatDate(due)}` : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
        {p.cover ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="titleSmall" style={{ fontWeight: '700' }}>
              {inr(p.cover)}
            </Text>
            <Text variant="labelSmall" style={muted(theme)}>
              cover
            </Text>
          </View>
        ) : (
          <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} />
        )}
      </View>
    </TouchableRipple>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
});
