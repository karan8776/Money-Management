import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Policy } from '@/db/schema';
import { formatDate, today } from '@/domain/dates';
import { nextPremiumDue } from '@/domain/insurance';
import { formatINR } from '@/domain/money';
import { healthReport } from '@/repos/health';
import { coverSummary, insuranceChecked, markInsuranceChecked } from '@/repos/insurance';
import { listMembers } from '@/repos/setup';
import { policyKindInfo, PREMIUM_FREQUENCIES } from '@/seed/defaults';
import { Note } from '@/ui/calc-kit';
import { CategoryAvatar, EmptyState, ProgressBar } from '@/ui/components';
import { useHideAmounts, useQuery, useStore } from '@/ui/data';
import { Button, HeroCard, ListGroup, ListRow, Overline, Section } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { alpha, categoryTint, dark, layout, space, type } from '@/ui/tokens';

export default function Insurance() {
  const p = useTokens();
  const store = useStore();
  const hidden = useHideAmounts();
  const todayISO = today();
  const cover = useQuery((s) => coverSummary(s, todayISO), [todayISO]);
  const rec = useQuery((s) => healthReport(s, todayISO).recommended, [todayISO]);
  const checked = useQuery(insuranceChecked);
  const members = useQuery(listMembers);
  const inr = (n: number) => (hidden ? '₹ ••••' : formatINR(n, { compact: true }));
  const add = () => router.push('/insurance/edit');

  if (!cover.active.length && !cover.lapsed.length) {
    return (
      <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
        <Stack.Screen options={{ title: 'Insurance' }} />
        <Section>
          <EmptyState
            icon="shield-account-outline"
            title="Is the family protected?"
            body={`Add your term, health and other policies to see if the cover is enough, and get a reminder before each premium is due.${
              rec.lifeCover ? ` For your income, aim for about ${inr(rec.lifeCover)} of term cover and ${inr(rec.healthCover)} of health cover.` : ''
            }`}
            action={
              <View style={{ gap: space.sm, alignSelf: 'stretch' }}>
                <Button mode="contained" icon="plus" onPress={add} style={styles.stretch}>
                  Add a policy
                </Button>
                {checked ? (
                  <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
                    Marked as no insurance. The health score counts it as no cover.
                  </Text>
                ) : (
                  <Button onPress={() => markInsuranceChecked(store)} style={styles.stretch}>
                    We don’t have any insurance
                  </Button>
                )}
              </View>
            }
          />
        </Section>
      </ScrollView>
    );
  }

  const lifePct = rec.lifeCover ? Math.min(100, Math.round((cover.lifeCover / rec.lifeCover) * 100)) : null;
  const healthPct = Math.min(100, Math.round((cover.healthCover / rec.healthCover) * 100));
  // Inside the hero, so from the dark palette.
  const tone = (pct: number) => (pct >= 100 ? dark.positive : pct >= 50 ? dark.warning : dark.negative);
  const employerOnly = cover.healthCover > 0 && cover.employerHealthCover >= cover.healthCover;
  const memberName = (id: string | null) => (id ? members.find((m) => m.id === id)?.name : undefined);
  const byKind = new Map<string, Policy[]>();
  for (const x of cover.active) byKind.set(x.kind, [...(byKind.get(x.kind) ?? []), x]);
  const earnersWithout = members.filter((m) => !cover.lifeByMember.get(m.id));

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Insurance' }} />
      <HeroCard>
        <View style={{ gap: space.xl }}>
          <CoverBar
            label="Life cover (term + life)"
            have={inr(cover.lifeCover)}
            need={rec.lifeCover ? inr(rec.lifeCover) : null}
            pct={lifePct}
            color={lifePct === null ? dark.lime : tone(lifePct)}
          />
          <CoverBar label="Health cover" have={inr(cover.healthCover)} need={inr(rec.healthCover)} pct={healthPct} color={tone(healthPct)} />
          <Text style={[type.bodySm, { color: dark.inkMuted }]}>
            {`Premiums: ${inr(cover.yearlyPremiums)} a year.`}
            {rec.lifeCover
              ? ' Recommended life cover is 10× yearly income plus what you owe on loans.'
              : ' Record your income to see the life cover you need.'}
          </Text>
        </View>
      </HeroCard>

      {employerOnly ||
      cover.lowCoverLife.length ||
      (members.length > 1 && cover.lifeCover > 0 && earnersWithout.length && earnersWithout.length < members.length) ? (
        <Section title="Worth a look">
          {employerOnly ? (
            <Note icon="briefcase-outline">
              All your health cover comes from an employer. It ends if you change or lose the job, often when you need it most. Buy a family floater
              of your own as well.
            </Note>
          ) : null}
          {cover.lowCoverLife.length ? (
            <Note icon="alert-outline">
              {`${cover.lowCoverLife.map((x) => x.name).join(', ')}: the cover is less than 10× the yearly premium. Plans like these mix insurance with saving and usually return 4–6%. A term plan gives far more cover for the money. Talk to an adviser before stopping one: surrendering early can cost a lot.`}
            </Note>
          ) : null}
          {members.length > 1 && cover.lifeCover > 0 && earnersWithout.length && earnersWithout.length < members.length ? (
            <Note icon="account-alert-outline">
              {`No term cover is set for ${earnersWithout.map((m) => m.name).join(' or ')}. Anyone who earns needs cover for their own income.`}
            </Note>
          ) : null}
        </Section>
      ) : null}

      <ListGroup title="Policies">
        {[...byKind.values()].flat().map((x) => (
          <PolicyRow key={x.id} p={x} member={memberName(x.memberId)} inr={inr} todayISO={todayISO} />
        ))}
        {!cover.active.length ? <ListRow icon="shield-off-outline" title="No policy is in force" /> : null}
        <ListRow icon="plus" title="Add policy" onPress={add} />
      </ListGroup>

      {cover.lapsed.length ? (
        <ListGroup title="Ended">
          {cover.lapsed.map((x) => (
            <PolicyRow key={x.id} p={x} member={memberName(x.memberId)} inr={inr} todayISO={todayISO} />
          ))}
        </ListGroup>
      ) : null}
      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        Premiums are not recorded as spending automatically. Add a recurring item for each one (category “Insurance”) to track them in your budget.
      </Text>
    </ScrollView>
  );
}

function CoverBar({ label, have, need, pct, color }: { label: string; have: string; need: string | null; pct: number | null; color: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Overline color={dark.inkMuted}>{label}</Overline>
        {pct !== null ? <Text style={[type.label, { color }]}>{pct}%</Text> : null}
      </View>
      <Text style={[type.display, { color: dark.ink }]}>
        {have}
        {need ? <Text style={[type.bodySm, { color: dark.inkMuted }]}>{`  of ${need} recommended`}</Text> : null}
      </Text>
      {pct !== null ? <ProgressBar value={pct} color={color} track={alpha(dark.ink, 0.14)} /> : null}
    </View>
  );
}

function PolicyRow({ p, member, inr, todayISO }: { p: Policy; member?: string; inr: (n: number) => string; todayISO: string }) {
  const t = useTokens();
  const info = policyKindInfo(p.kind);
  const due = nextPremiumDue(p, todayISO);
  const per = PREMIUM_FREQUENCIES.find((f) => f.value === p.frequency)?.per ?? '';
  const sub = [info.label, member ?? (p.kind === 'health' ? 'Family' : null), p.employer ? 'Employer' : null, p.insurer].filter(Boolean).join(' · ');
  const premium = [p.premium ? `${inr(p.premium)} ${per}` : null, due ? `next due ${formatDate(due)}` : null].filter(Boolean).join(' · ');
  return (
    <ListRow
      left={<CategoryAvatar icon={info.icon} color={categoryTint(info.color, t.mode).fg} size={36} />}
      title={p.name}
      description={premium ? `${sub}\n${premium}` : sub}
      right={
        p.cover ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[type.amount, { color: t.ink }]}>{inr(p.cover)}</Text>
            <Text style={[type.bodySm, { color: t.inkMuted }]}>cover</Text>
          </View>
        ) : undefined
      }
      chevron
      onPress={() => router.push({ pathname: '/insurance/edit', params: { id: p.id } })}
    />
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  stretch: { alignSelf: 'stretch' },
});
