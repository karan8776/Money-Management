import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, IconButton, Text, useTheme } from 'react-native-paper';

import { today } from '@/domain/dates';
import type { Regime, RegimeTax, RoomKey, TaxComparison } from '@/domain/tax';
import { taxReport, type AutoItem, type TaxReport } from '@/repos/tax';
import { Note } from '@/ui/calc-kit';
import { Card, EmptyState, Icon, muted, ProgressBar, SectionTitle, useTone } from '@/ui/components';
import { useQuery } from '@/ui/data';
import { REGIME_LABEL, RegimeCompare, useInr, verdict } from '@/ui/tax';

const ROOM_HOW: Record<RoomKey, string> = {
  c80: 'PPF, ELSS, a 5-year tax-saver FD or Sukanya Samriddhi',
  ccd1b: 'NPS Tier 1, over and above 80C',
  d80Self: 'a health policy or top-up for your family',
};

export default function MemberTax() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ id: string; year?: string }>();
  const year = params.year ? Number(params.year) : undefined;
  const r = useQuery((s) => taxReport(s, params.id, today(), year), [params.id, year]);
  const edit = () => router.push({ pathname: '/tax/edit', params: { id: params.id, year: String(r?.fy.startYear ?? '') } });

  if (!r) return null;
  const c = r.comparison;
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: theme.colors.background }}>
      <Stack.Screen
        options={{
          title: `Tax: ${r.member.name}`,
          headerRight: () => <IconButton icon="pencil-outline" accessibilityLabel="Edit tax details" onPress={edit} />,
        }}
      />
      {!c ? (
        <Card>
          <EmptyState
            icon="file-percent-outline"
            title="Add your salary to compare"
            body="Enter the gross salary from your payslip or Form 16. What the app already knows is counted for you."
            action={
              <Button mode="contained" icon="pencil-outline" onPress={edit}>
                Add details
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <Hero r={r} c={c} />
          <Balance r={r} c={c} />
          {r.fy.current ? <SaveMore c={c} /> : null}
          <Deductions t={c.old} />
          <Records items={r.auto} current={r.fy.current} onEdit={edit} />
          <Workings c={c} />
          <Note>
            Figures for the whole year: what’s been paid plus what’s due by 31 March (SIPs, premiums, EMIs, rent). An estimate to plan with,
            not tax advice.
          </Note>
        </>
      )}
    </ScrollView>
  );
}

function Hero({ r, c }: { r: TaxReport; c: TaxComparison }) {
  const theme = useTheme();
  const inr = useInr();
  const fg = theme.colors.onPrimaryContainer;
  let detail: string;
  if (c.better === 'old') {
    detail = 'Ask your employer to deduct tax under the old regime, or choose it when you file your return.';
  } else if (c.oldIfFilled < c.new.total) {
    detail = `Using all your unused limits would make the old regime ${inr(c.new.total - c.oldIfFilled)} cheaper: see below.`;
  } else if (c.saving > 0) {
    detail = `The old regime would need ${inr(c.breakEven)} more in deductions to match. Even your unused limits don’t get there, so there’s no need to invest just to save tax.`;
  } else detail = '';
  return (
    <Card style={{ backgroundColor: theme.colors.primaryContainer, borderColor: 'transparent', gap: 10 }}>
      <Text variant="labelLarge" style={{ color: fg, opacity: 0.85 }}>
        {`Tax year ${r.fy.label} · whole year`}
      </Text>
      <RegimeCompare c={c} onContainer />
      <Text variant="titleMedium" style={{ fontWeight: '800', color: fg }}>
        {verdict(c, inr)}
      </Text>
      {detail ? (
        <Text variant="bodyMedium" style={{ color: fg }}>
          {detail}
        </Text>
      ) : null}
      {r.profileFrom === 'last' ? (
        <Text variant="bodySmall" style={{ color: fg, fontWeight: '600' }}>
          Based on last year’s salary and details. Tap the pencil to update and save them for this year.
        </Text>
      ) : null}
    </Card>
  );
}

function Balance({ r, c }: { r: TaxReport; c: TaxComparison }) {
  const theme = useTheme();
  const t = useTone();
  const inr = useInr();
  const p = r.profile!;
  const declared = p.declared;
  if (r.balance === null) return null;
  const regime: Regime = declared ?? c.better;
  const refund = r.balance < 0;
  return (
    <Card style={{ gap: 6 }}>
      <View style={[styles.row, { gap: 8 }]}>
        <Icon name={refund ? 'cash-refund' : 'cash-clock'} color={refund ? t.income : t.warning} size={20} />
        <Text variant="titleSmall" style={{ fontWeight: '700', flex: 1 }}>
          {r.balance === 0 ? 'All tax paid' : refund ? `Refund of about ${inr(-r.balance)}` : `About ${inr(r.balance)} still to pay`}
        </Text>
      </View>
      <Text variant="bodySmall" style={muted(theme)}>
        {`${inr(p.taxPaid)} paid as TDS and advance tax, against ${inr(c[regime].total)} under the ${regime} regime${declared ? ' your employer uses' : ''}.`}
        {!refund && r.balance > 0 && r.fy.current ? ' Your employer usually deducts the rest from the remaining salaries.' : ''}
      </Text>
    </Card>
  );
}

function SaveMore({ c }: { c: TaxComparison }) {
  const theme = useTheme();
  const inr = useInr();
  const items = c.room.filter((x) => x.saves > 0);
  if (!items.length) return null;
  const worthIt = c.oldIfFilled < c.new.total;
  return (
    <>
      <SectionTitle title={worthIt ? 'Save tax by 31 March' : 'Unused limits (old regime)'} />
      <Card padded={false}>
        {items.map((x, i) => (
          <View key={x.key} style={[styles.item, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
            <View style={[styles.row, { gap: 10 }]}>
              <Text variant="bodyLarge" style={{ fontWeight: '600', flex: 1 }}>
                {worthIt ? `Invest ${inr(x.room)} more` : `${inr(x.room)} unused`}
              </Text>
              <Text variant="labelMedium" style={[styles.badge, { backgroundColor: theme.colors.secondaryContainer, color: theme.colors.onSecondaryContainer }]}>
                {x.section}
              </Text>
            </View>
            <Text variant="bodySmall" style={muted(theme)}>
              {`In ${ROOM_HOW[x.key]}. Saves ${inr(x.saves)} under the old regime.`}
            </Text>
          </View>
        ))}
      </Card>
      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4 }]}>
        {worthIt
          ? `With all of these, the old regime would cost ${inr(c.oldIfFilled)}, ${inr(c.new.total - c.oldIfFilled)} less than the new one. Invest only money you’d save anyway: a tax deduction is no reason to lock up money you need.`
          : 'These only reduce tax under the old regime. With them the new regime is still cheaper for you, so investing just for tax won’t help.'}
      </Text>
    </>
  );
}

function Deductions({ t: tax }: { t: RegimeTax }) {
  const theme = useTheme();
  const tone = useTone();
  const inr = useInr();
  const lines = tax.lines.filter((l) => l.key !== 'standard' && l.key !== 'rentRepairs');
  if (!lines.length) return null;
  return (
    <>
      <SectionTitle title="Deductions (old regime)" />
      <Card padded={false}>
        {lines.map((l, i) => (
          <View key={l.key} style={[styles.item, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
            <View style={[styles.row, { gap: 10 }]}>
              <View style={{ flex: 1 }}>
                <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
                  {l.section}
                </Text>
                <Text variant="bodySmall" style={muted(theme)}>
                  {l.label}
                </Text>
              </View>
              <Text variant="titleSmall" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                {l.limit ? `${inr(l.allowed, true)} / ${inr(l.limit, true)}` : inr(l.allowed)}
              </Text>
            </View>
            {l.limit ? <ProgressBar value={(l.allowed / l.limit) * 100} color={l.allowed >= l.limit ? tone.income : theme.colors.primary} /> : null}
            {l.key === 'hra' && l.allowed === 0 && l.claimed > 0 ? (
              <Text variant="bodySmall" style={{ color: tone.warning }}>
                Add your basic pay and HRA received to work out the HRA exemption.
              </Text>
            ) : l.claimed > l.allowed && l.limit ? (
              <Text variant="bodySmall" style={muted(theme)}>
                {`${inr(l.claimed)} paid; the limit is ${inr(l.limit)}.`}
              </Text>
            ) : null}
          </View>
        ))}
      </Card>
    </>
  );
}

function Records({ items, current, onEdit }: { items: AutoItem[]; current: boolean; onEdit: () => void }) {
  const theme = useTheme();
  const inr = useInr();
  const shown = items.filter((i) => i.value > 0 || i.override !== null);
  return (
    <>
      <SectionTitle title="Investments, premiums, loans and rent" />
      <Card padded={false}>
        {shown.length ? (
          shown.map((i, n) => (
            <View key={i.key} style={[styles.item, n > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.colors.outlineVariant }]}>
              <View style={[styles.row, { gap: 10 }]}>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyLarge" style={{ fontWeight: '600' }}>
                    {i.label}
                  </Text>
                  <Text variant="bodySmall" style={muted(theme)} numberOfLines={2}>
                    {i.override !== null
                      ? 'Amount you entered'
                      : [
                          `${inr(i.paid)} paid`,
                          current && i.due ? `${inr(i.due)} due by 31 Mar` : null,
                          i.sources.length ? i.sources.join(', ') : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text variant="titleSmall" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                    {inr(i.value)}
                  </Text>
                  <Text variant="labelSmall" style={muted(theme)}>
                    {i.section}
                  </Text>
                </View>
              </View>
            </View>
          ))
        ) : (
          <Text variant="bodyMedium" style={[muted(theme), styles.item]}>
            Nothing yet. Investments in PPF, EPF, NPS or a tax-saver fund, insurance premiums, home or education loan EMIs and rent are found
            here as you record them.
          </Text>
        )}
      </Card>
      <Text variant="bodySmall" style={[muted(theme), { paddingHorizontal: 4 }]} onPress={onEdit}>
        EPF and NPS deducted from salary, and payments made outside the app, aren’t in your records: add them in{' '}
        <Text variant="bodySmall" style={{ color: theme.colors.primary, fontWeight: '600' }}>
          Edit details
        </Text>
        . Mark ELSS funds and tax-saver FDs as “tax saver” on the investment.
      </Text>
    </>
  );
}

function Workings({ c }: { c: TaxComparison }) {
  const theme = useTheme();
  const inr = useInr();
  const [regime, setRegime] = useState<Regime>(c.better);
  const t = c[regime];
  const row = (label: string, value: string, strong = false, key?: string) => (
    <View key={key ?? label} style={[styles.row, { gap: 8, paddingVertical: 3 }]}>
      <Text variant={strong ? 'bodyLarge' : 'bodyMedium'} style={[{ flex: 1 }, strong ? { fontWeight: '700' } : muted(theme)]}>
        {label}
      </Text>
      <Text variant={strong ? 'bodyLarge' : 'bodyMedium'} style={{ fontVariant: ['tabular-nums'], fontWeight: strong ? '700' : '400' }}>
        {value}
      </Text>
    </View>
  );
  const salaryLines = t.lines.filter((l) => ['standard', 'professionalTax', 'hra'].includes(l.key));
  const houseLines = t.lines.filter((l) => ['rentRepairs', 'homeLoanInterest'].includes(l.key));
  const viaLines = t.lines.filter((l) => !salaryLines.includes(l) && !houseLines.includes(l));
  const gross = t.salaryIncome + salaryLines.reduce((s, l) => s + l.allowed, 0);
  return (
    <>
      <SectionTitle title="How it’s worked out" />
      <Card style={{ gap: 4 }}>
        <View style={[styles.row, { gap: 8, marginBottom: 8 }]}>
          {(['new', 'old'] as const).map((r) => (
            <Chip key={r} compact selected={regime === r} onPress={() => setRegime(r)}>
              {REGIME_LABEL[r]}
            </Chip>
          ))}
        </View>
        {gross > 0 ? row('Salary', inr(gross)) : null}
        {salaryLines.map((l) => row(`− ${l.label}`, inr(l.allowed), false, l.key))}
        {t.houseProperty !== 0 || houseLines.length ? row('Income from house property', inr(t.houseProperty), false, 'hp') : null}
        {t.otherIncome ? row('Other income', inr(t.otherIncome)) : null}
        {row('Gross total income', inr(t.grossIncome), true)}
        {viaLines.map((l) => row(`− ${l.section}: ${l.label}`, inr(l.allowed), false, l.key))}
        {row('Taxable income', inr(t.taxable), true)}
        <View style={{ height: 6 }} />
        {t.bands
          .filter((b) => b.ratePct > 0)
          .map((b) => row(`${inr(b.from, true)}–${inr(b.to, true)} at ${b.ratePct}%`, inr(b.tax), false, `b${b.from}`))}
        {t.rebate ? row('− Rebate (87A)', inr(t.rebate)) : null}
        {t.surcharge ? row('+ Surcharge', inr(t.surcharge)) : null}
        {t.cess ? row('+ Health & education cess (4%)', inr(t.cess)) : null}
        {row(t.total !== t.slabTax - t.rebate + t.surcharge + t.cess ? 'Tax for the year (to the nearest ₹10)' : 'Tax for the year', inr(t.total), true)}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  item: { padding: 16, gap: 6 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
});
