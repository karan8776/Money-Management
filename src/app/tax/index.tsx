import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import { fyLabel } from '@/domain/tax-rules';
import { familyTax, financialYear, setTaxPayer, taxPayer, type TaxReport } from '@/repos/tax';
import { listMembers } from '@/repos/setup';
import { Note } from '@/ui/calc-kit';
import { Icon } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { Button, Chip, Choices, HeroCard, IconTile, Overline, Pressable, Section, SegmentedControl } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, radius, space, type } from '@/ui/tokens';
import { RegimeCompare, useInr, verdict } from '@/ui/tax';

export default function TaxHelper() {
  const p = useTokens();
  const store = useStore();
  const todayISO = today();
  const thisYear = financialYear(todayISO).startYear;
  const [year, setYear] = useState(thisYear);
  const reports = useQuery((s) => familyTax(s, todayISO, year), [todayISO, year]);
  const members = useQuery(listMembers);
  const payer = useQuery((s) => taxPayer(s));
  const fy = financialYear(todayISO, year);
  const rules = reports[0]?.rules;

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen options={{ title: 'Tax helper' }} />

      <HeroCard>
        <View style={{ gap: space.lg }}>
          <View style={{ gap: space.xs }}>
            <Overline color={dark.inkMuted}>Tax year</Overline>
            <Text style={[type.headline, { color: dark.ink }]}>{fy.label}</Text>
            <Text style={[type.bodySm, { color: dark.inkMuted }]}>
              {fy.current
                ? `${fy.daysLeft} days left to invest and claim for this year (31 March).`
                : `Ended 31 March ${year + 1}. Use it to check your return before filing (usually by 31 July).`}
            </Text>
          </View>
          <SegmentedControl
            value={String(year)}
            onValueChange={(v) => setYear(Number(v))}
            buttons={[thisYear, thisYear - 1].map((y) => ({ value: String(y), label: fyLabel(y) }))}
          />
          <Text style={[type.bodySm, { color: dark.inkMuted }]}>
            Old or new regime? See which costs less for each of you, what you’ve already invested for 80C, 80D and NPS, and what more is worth
            investing before the year ends.
          </Text>
        </View>
      </HeroCard>

      {reports.map((r) => (
        <MemberCard key={r.member.id} r={r} />
      ))}

      {members.length > 1 ? (
        <Section
          title="Joint and family items"
          footnote="Joint accounts, family health policies and rent without a “paid by” count for one person. Joint home and education loans are split equally."
        >
          <Choices label="Who claims them">
            {members.map((m) => (
              <Chip key={m.id} emoji={m.emoji} selected={payer === m.id} onPress={() => setTaxPayer(store, m.id)}>
                {m.name}
              </Chip>
            ))}
          </Choices>
        </Section>
      ) : null}

      <View style={{ gap: space.sm, paddingHorizontal: space.xs }}>
        {reports[0]?.outOfDate ? (
          <Note icon="alert-outline">{`This app version has no rules for ${fy.label} yet, so the ${rules?.label ?? 'latest'} rules are used. Update the app when the year’s budget changes them.`}</Note>
        ) : null}
        {rules ? <Note>{rules.note}</Note> : null}
        <Note>
          Covers salary, interest, other income and rent received with the common deductions. Capital gains, business income and special cases are not
          included. An estimate to plan with, not tax advice: check with Form 16 or a tax professional before filing.
        </Note>
      </View>
    </ScrollView>
  );
}

function MemberCard({ r }: { r: TaxReport }) {
  const p = useTokens();
  const inr = useInr();
  const c = r.comparison;
  const open = () => router.push({ pathname: '/tax/member', params: { id: r.member.id, year: String(r.fy.startYear) } });
  const setup = () => router.push({ pathname: '/tax/edit', params: { id: r.member.id, year: String(r.fy.startYear) } });
  const top = c?.room[0];
  const declaredWrong = c && r.profile?.declared && r.profile.declared !== c.better && c.saving > 0;
  const box = [styles.card, { backgroundColor: p.surface, borderColor: p.hairline }];
  const head = (
    <View style={[styles.row, { gap: space.md }]}>
      <View style={[styles.emoji, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
        <Text style={{ fontSize: 20 }}>{r.member.emoji}</Text>
      </View>
      <Text style={[type.title, { color: p.ink, flex: 1 }]}>{r.member.name}</Text>
      {c ? <Icon name="chevron-right" size={20} color={p.inkFaint} /> : null}
    </View>
  );

  // No figures yet: a plain card whose button opens the form (no press target inside another).
  if (!c) {
    return (
      <View style={box}>
        {head}
        <Text style={[type.bodySm, { color: p.inkMuted }]}>
          Add your salary from your payslip to compare the regimes. Investments, premiums, loans and rent already in the app are counted for you.
        </Text>
        <Button mode="tonal" icon="plus" onPress={setup}>
          Add salary and details
        </Button>
      </View>
    );
  }

  return (
    <Pressable onPress={open} scaleTo={0.985} style={box} accessibilityRole="button" accessibilityLabel={`Tax for ${r.member.name}`}>
      {head}
      <RegimeCompare c={c} />
      <Text style={[type.titleSm, { color: p.ink }]}>{verdict(c, inr)}</Text>
      {declaredWrong ? (
        <View style={[styles.row, { gap: space.sm, alignItems: 'flex-start' }]}>
          <Icon name="swap-horizontal" size={18} color={p.warning} />
          <Text style={[type.bodySm, { flex: 1, color: p.warning }]}>
            {`Your employer deducts tax under the ${r.profile!.declared} regime. You can still pick the ${c.better} one when you file.`}
          </Text>
        </View>
      ) : null}
      {top && top.saves > 0 ? (
        <View style={[styles.row, { gap: space.sm, alignItems: 'flex-start' }]}>
          <IconTile icon="piggy-bank-outline" size={28} />
          <Text style={[type.bodySm, { color: p.inkMuted, flex: 1 }]}>
            {`${inr(top.room)} of ${top.section} unused: it would save ${inr(top.saves)} under the old regime.`}
          </Text>
        </View>
      ) : null}
      {r.profileFrom === 'last' ? (
        <Text style={[type.bodySm, { color: p.warning }]}>Using last year’s salary and details. Open and save them for this year.</Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  emoji: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
