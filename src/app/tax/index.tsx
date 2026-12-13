import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Text, TouchableRipple, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import { fyLabel } from '@/domain/tax-rules';
import { familyTax, financialYear, setTaxPayer, taxPayer, type TaxReport } from '@/repos/tax';
import { listMembers } from '@/repos/setup';
import { Note } from '@/ui/calc-kit';
import { Card, Icon, muted, SectionTitle, useTone } from '@/ui/components';
import { useQuery, useStore } from '@/ui/data';
import { RegimeCompare, useInr, verdict } from '@/ui/tax';

export default function TaxHelper() {
  const theme = useTheme();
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
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen options={{ title: 'Tax helper' }} />

      <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 8 }}>
        <View style={[styles.row, { gap: 10 }]}>
          <Icon name="file-percent-outline" color={theme.colors.onPrimaryContainer} size={26} />
          <View style={{ flex: 1 }}>
            <Text variant="titleMedium" style={{ fontWeight: '800', color: theme.colors.onPrimaryContainer }}>
              {`Tax year ${fy.label}`}
            </Text>
            <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer }}>
              {fy.current
                ? `${fy.daysLeft} days left to invest and claim for this year (31 March).`
                : `Ended 31 March ${year + 1}. Use it to check your return before filing (usually by 31 July).`}
            </Text>
          </View>
        </View>
        <Text variant="bodyMedium" style={{ color: theme.colors.onPrimaryContainer }}>
          Old or new regime? See which costs less for each of you, what you’ve already invested for 80C, 80D and NPS, and what more is
          worth investing before the year ends.
        </Text>
        <View style={[styles.row, { gap: 8 }]}>
          {[thisYear, thisYear - 1].map((y) => (
            <Chip key={y} compact selected={year === y} onPress={() => setYear(y)}>
              {fyLabel(y)}
            </Chip>
          ))}
        </View>
      </Card>

      {reports.map((r) => (
        <MemberCard key={r.member.id} r={r} />
      ))}

      {members.length > 1 ? (
        <>
          <SectionTitle title="Joint and family items" />
          <Card style={{ gap: 8 }}>
            <Text variant="bodyMedium">
              Joint accounts, family health policies and rent without a “paid by” count for one person. Joint home and education loans are
              split equally.
            </Text>
            <View style={[styles.row, { gap: 8, flexWrap: 'wrap' }]}>
              {members.map((m) => (
                <Chip key={m.id} selected={payer === m.id} onPress={() => setTaxPayer(store, m.id)}>
                  {`${m.emoji} ${m.name} claims them`}
                </Chip>
              ))}
            </View>
          </Card>
        </>
      ) : null}

      <View style={{ gap: 8, paddingHorizontal: 4 }}>
        {reports[0]?.outOfDate ? (
          <Note icon="alert-outline">{`This app version has no rules for ${fy.label} yet, so the ${rules?.label ?? 'latest'} rules are used. Update the app when the year’s budget changes them.`}</Note>
        ) : null}
        {rules ? <Note>{rules.note}</Note> : null}
        <Note>
          Covers salary, interest, other income and rent received with the common deductions. Capital gains, business income and special
          cases are not included. An estimate to plan with, not tax advice: check with Form 16 or a tax professional before filing.
        </Note>
      </View>
    </ScrollView>
  );
}

function MemberCard({ r }: { r: TaxReport }) {
  const theme = useTheme();
  const t = useTone();
  const inr = useInr();
  const c = r.comparison;
  const open = () => router.push({ pathname: '/tax/member', params: { id: r.member.id, year: String(r.fy.startYear) } });
  const setup = () => router.push({ pathname: '/tax/edit', params: { id: r.member.id, year: String(r.fy.startYear) } });
  const top = c?.room[0];
  const declaredWrong = c && r.profile?.declared && r.profile.declared !== c.better && c.saving > 0;

  return (
    <TouchableRipple onPress={c ? open : setup} style={{ borderRadius: 20 }} accessibilityLabel={`Tax for ${r.member.name}`}>
      <Card style={{ gap: 12 }}>
        <View style={[styles.row, { gap: 10 }]}>
          <Text variant="titleMedium" style={{ fontWeight: '700', flex: 1 }}>
            {`${r.member.emoji} ${r.member.name}`}
          </Text>
          {c ? <Icon name="chevron-right" color={theme.colors.onSurfaceVariant} /> : null}
        </View>
        {c ? (
          <>
            <RegimeCompare c={c} />
            <Text variant="bodyMedium" style={{ fontWeight: '600' }}>
              {verdict(c, inr)}
            </Text>
            {declaredWrong ? (
              <View style={[styles.row, { gap: 6, alignItems: 'flex-start' }]}>
                <Icon name="swap-horizontal" size={18} color={t.warning} />
                <Text variant="bodySmall" style={{ flex: 1, color: t.warning }}>
                  {`Your employer deducts tax under the ${r.profile!.declared} regime. You can still pick the ${c.better} one when you file.`}
                </Text>
              </View>
            ) : null}
            {top && top.saves > 0 ? (
              <View style={[styles.row, { gap: 6, alignItems: 'flex-start' }]}>
                <Icon name="piggy-bank-outline" size={18} color={theme.colors.primary} />
                <Text variant="bodySmall" style={[muted(theme), { flex: 1 }]}>
                  {`${inr(top.room)} of ${top.section} unused: it would save ${inr(top.saves)} under the old regime.`}
                </Text>
              </View>
            ) : null}
            {r.profileFrom === 'last' ? (
              <Text variant="bodySmall" style={{ color: t.warning }}>
                Using last year’s salary and details. Open and save them for this year.
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <Text variant="bodyMedium" style={muted(theme)}>
              Add your salary from your payslip to compare the regimes. Investments, premiums, loans and rent already in the app are counted
              for you.
            </Text>
            <Button mode="contained-tonal" icon="plus" style={{ alignSelf: 'flex-start' }} onPress={setup}>
              Add salary and details
            </Button>
          </>
        )}
      </Card>
    </TouchableRipple>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
