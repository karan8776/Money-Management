import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { today } from '@/domain/dates';
import type { Regime, RegimeTax, RoomKey, TaxComparison } from '@/domain/tax';
import { taxReport, type AutoItem, type TaxReport } from '@/repos/tax';
import { Note } from '@/ui/calc-kit';
import { EmptyState, ProgressBar } from '@/ui/components';
import { useQuery } from '@/ui/data';
import { Button, Callout, HeroCard, IconButton, ListGroup, ListRow, Overline, Section, SegmentedControl } from '@/ui/kit';
import { useTokens } from '@/ui/theme';
import { dark, layout, radius, space, type } from '@/ui/tokens';
import { REGIME_LABEL, RegimeCompare, useInr, verdict } from '@/ui/tax';

const ROOM_HOW: Record<RoomKey, string> = {
  c80: 'PPF, ELSS, a 5-year tax-saver FD or Sukanya Samriddhi',
  ccd1b: 'NPS Tier 1, over and above 80C',
  d80Self: 'a health policy or top-up for your family',
};

export default function MemberTax() {
  const p = useTokens();
  const params = useLocalSearchParams<{ id: string; year?: string }>();
  const year = params.year ? Number(params.year) : undefined;
  const r = useQuery((s) => taxReport(s, params.id, today(), year), [params.id, year]);
  const edit = () => router.push({ pathname: '/tax/edit', params: { id: params.id, year: String(r?.fy.startYear ?? '') } });

  if (!r) return null;
  const c = r.comparison;
  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }}>
      <Stack.Screen
        options={{
          title: `Tax: ${r.member.name}`,
          headerRight: () => <IconButton icon="pencil-outline" accessibilityLabel="Edit tax details" onPress={edit} />,
        }}
      />
      {!c ? (
        <Section>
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
        </Section>
      ) : (
        <>
          <Hero r={r} c={c} />
          <Balance r={r} c={c} />
          {r.fy.current ? <SaveMore c={c} /> : null}
          <Deductions t={c.old} />
          <Records items={r.auto} current={r.fy.current} onEdit={edit} />
          <Workings c={c} />
          <Note>
            Figures for the whole year: what’s been paid plus what’s due by 31 March (SIPs, premiums, EMIs, rent). An estimate to plan with, not tax
            advice.
          </Note>
        </>
      )}
    </ScrollView>
  );
}

function Hero({ r, c }: { r: TaxReport; c: TaxComparison }) {
  const inr = useInr();
  let detail: string;
  if (c.better === 'old') {
    detail = 'Ask your employer to deduct tax under the old regime, or choose it when you file your return.';
  } else if (c.oldIfFilled < c.new.total) {
    detail = `Using all your unused limits would make the old regime ${inr(c.new.total - c.oldIfFilled)} cheaper: see below.`;
  } else if (c.saving > 0) {
    detail = `The old regime would need ${inr(c.breakEven)} more in deductions to match. Even your unused limits don’t get there, so there’s no need to invest just to save tax.`;
  } else detail = '';
  return (
    <HeroCard>
      <View style={{ gap: space.lg }}>
        <Overline color={dark.inkMuted}>{`Tax year ${r.fy.label} · whole year`}</Overline>
        <RegimeCompare c={c} onContainer />
        <View style={{ gap: space.xs }}>
          <Text style={[type.title, { color: dark.ink }]}>{verdict(c, inr)}</Text>
          {detail ? <Text style={[type.bodySm, { color: dark.inkMuted }]}>{detail}</Text> : null}
        </View>
        {r.profileFrom === 'last' ? (
          <Text style={[type.bodySm, { color: dark.warning }]}>
            Based on last year’s salary and details. Tap the pencil to update and save them for this year.
          </Text>
        ) : null}
      </View>
    </HeroCard>
  );
}

function Balance({ r, c }: { r: TaxReport; c: TaxComparison }) {
  const inr = useInr();
  const prof = r.profile!;
  const declared = prof.declared;
  if (r.balance === null) return null;
  const regime: Regime = declared ?? c.better;
  const refund = r.balance < 0;
  return (
    <Callout
      tone={r.balance === 0 || refund ? 'success' : 'warning'}
      icon={refund ? 'cash-refund' : 'cash-clock'}
      title={r.balance === 0 ? 'All tax paid' : refund ? `Refund of about ${inr(-r.balance)}` : `About ${inr(r.balance)} still to pay`}
      body={
        `${inr(prof.taxPaid)} paid as TDS and advance tax, against ${inr(c[regime].total)} under the ${regime} regime${declared ? ' your employer uses' : ''}.` +
        (!refund && r.balance > 0 && r.fy.current ? ' Your employer usually deducts the rest from the remaining salaries.' : '')
      }
    />
  );
}

function SectionPill({ children }: { children: string }) {
  const p = useTokens();
  return (
    <View style={[styles.pill, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
      <Text style={[type.label, { color: p.inkMuted }]}>{children}</Text>
    </View>
  );
}

function SaveMore({ c }: { c: TaxComparison }) {
  const p = useTokens();
  const inr = useInr();
  const items = c.room.filter((x) => x.saves > 0);
  if (!items.length) return null;
  const worthIt = c.oldIfFilled < c.new.total;
  return (
    <View style={{ gap: space.sm }}>
      <ListGroup title={worthIt ? 'Save tax by 31 March' : 'Unused limits (old regime)'} inset={space.lg}>
        {items.map((x) => (
          <ListRow
            key={x.key}
            title={worthIt ? `Invest ${inr(x.room)} more` : `${inr(x.room)} unused`}
            description={`Saves ${inr(x.saves)} under the old regime. In ${ROOM_HOW[x.key]}.`}
            right={<SectionPill>{x.section}</SectionPill>}
          />
        ))}
      </ListGroup>
      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        {worthIt
          ? `With all of these, the old regime would cost ${inr(c.oldIfFilled)}, ${inr(c.new.total - c.oldIfFilled)} less than the new one. Invest only money you’d save anyway: a tax deduction is no reason to lock up money you need.`
          : 'These only reduce tax under the old regime. With them the new regime is still cheaper for you, so investing just for tax won’t help.'}
      </Text>
    </View>
  );
}

function Deductions({ t: tax }: { t: RegimeTax }) {
  const p = useTokens();
  const inr = useInr();
  const lines = tax.lines.filter((l) => l.key !== 'standard' && l.key !== 'rentRepairs');
  if (!lines.length) return null;
  return (
    <ListGroup title="Deductions (old regime)" inset={space.lg}>
      {lines.map((l) => (
        <View key={l.key} style={styles.item}>
          <View style={[styles.row, { gap: space.md }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.titleSm, { color: p.ink, fontSize: 15 }]}>{l.section}</Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]}>{l.label}</Text>
            </View>
            <Text style={[type.amount, { color: p.ink }]}>{l.limit ? `${inr(l.allowed, true)} / ${inr(l.limit, true)}` : inr(l.allowed)}</Text>
          </View>
          {l.limit ? (
            <ProgressBar
              value={(l.allowed / l.limit) * 100}
              color={l.allowed >= l.limit ? p.positive : p.mode === 'dark' ? p.lime : p.link}
              height={6}
            />
          ) : null}
          {l.key === 'hra' && l.allowed === 0 && l.claimed > 0 ? (
            <Text style={[type.bodySm, { color: p.warning }]}>Add your basic pay and HRA received to work out the HRA exemption.</Text>
          ) : l.claimed > l.allowed && l.limit ? (
            <Text style={[type.bodySm, { color: p.inkMuted }]}>{`${inr(l.claimed)} paid; the limit is ${inr(l.limit)}.`}</Text>
          ) : null}
        </View>
      ))}
    </ListGroup>
  );
}

function Records({ items, current, onEdit }: { items: AutoItem[]; current: boolean; onEdit: () => void }) {
  const p = useTokens();
  const inr = useInr();
  const shown = items.filter((i) => i.value > 0 || i.override !== null);
  return (
    <View style={{ gap: space.sm }}>
      <ListGroup title="Investments, premiums, loans and rent" inset={space.lg}>
        {shown.length ? (
          shown.map((i) => (
            <ListRow
              key={i.key}
              title={i.label}
              description={
                i.override !== null
                  ? 'Amount you entered'
                  : [`${inr(i.paid)} paid`, current && i.due ? `${inr(i.due)} due by 31 Mar` : null, i.sources.length ? i.sources.join(', ') : null]
                      .filter(Boolean)
                      .join(' · ')
              }
              right={
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[type.amount, { color: p.ink }]}>{inr(i.value)}</Text>
                  <Text style={[type.bodySm, { color: p.inkMuted }]}>{i.section}</Text>
                </View>
              }
            />
          ))
        ) : (
          <Text style={[type.bodySm, { color: p.inkMuted }, styles.item]}>
            Nothing yet. Investments in PPF, EPF, NPS or a tax-saver fund, insurance premiums, home or education loan EMIs and rent are found here as
            you record them.
          </Text>
        )}
      </ListGroup>
      <Text style={[type.bodySm, { color: p.inkMuted, paddingHorizontal: space.xs }]}>
        EPF and NPS deducted from salary, and payments made outside the app, aren’t in your records: add them in Edit details. Mark ELSS funds and
        tax-saver FDs as “tax saver” on the investment.
      </Text>
      <Button icon="pencil-outline" onPress={onEdit}>
        Edit details
      </Button>
    </View>
  );
}

function Workings({ c }: { c: TaxComparison }) {
  const p = useTokens();
  const inr = useInr();
  const [regime, setRegime] = useState<Regime>(c.better);
  const t = c[regime];
  const row = (label: string, value: string, strong = false, key?: string) => (
    <View
      key={key ?? label}
      style={[styles.row, { gap: space.sm, paddingVertical: 3 }, strong ? styles.strong : null, strong ? { borderColor: p.hairline } : null]}
    >
      <Text style={[strong ? type.titleSm : type.bodySm, { flex: 1, color: strong ? p.ink : p.inkMuted }]}>{label}</Text>
      <Text style={[strong ? type.amount : type.bodySm, { color: p.ink, fontVariant: ['tabular-nums'] }]}>{value}</Text>
    </View>
  );
  const salaryLines = t.lines.filter((l) => ['standard', 'professionalTax', 'hra'].includes(l.key));
  const houseLines = t.lines.filter((l) => ['rentRepairs', 'homeLoanInterest'].includes(l.key));
  const viaLines = t.lines.filter((l) => !salaryLines.includes(l) && !houseLines.includes(l));
  const gross = t.salaryIncome + salaryLines.reduce((s, l) => s + l.allowed, 0);
  return (
    <Section title="How it’s worked out">
      <SegmentedControl
        value={regime}
        onValueChange={setRegime}
        buttons={(['new', 'old'] as const).map((r) => ({ value: r, label: REGIME_LABEL[r] }))}
      />
      <View style={{ gap: 2 }}>
        {gross > 0 ? row('Salary', inr(gross)) : null}
        {salaryLines.map((l) => row(`− ${l.label}`, inr(l.allowed), false, l.key))}
        {t.houseProperty !== 0 || houseLines.length ? row('Income from house property', inr(t.houseProperty), false, 'hp') : null}
        {t.otherIncome ? row('Other income', inr(t.otherIncome)) : null}
        {row('Gross total income', inr(t.grossIncome), true)}
        {viaLines.map((l) => row(`− ${l.section}: ${l.label}`, inr(l.allowed), false, l.key))}
        {row('Taxable income', inr(t.taxable), true)}
        <View style={{ height: space.sm }} />
        {t.bands
          .filter((b) => b.ratePct > 0)
          .map((b) => row(`${inr(b.from, true)}–${inr(b.to, true)} at ${b.ratePct}%`, inr(b.tax), false, `b${b.from}`))}
        {t.rebate ? row('− Rebate (87A)', inr(t.rebate)) : null}
        {t.surcharge ? row('+ Surcharge', inr(t.surcharge)) : null}
        {t.cess ? row('+ Health & education cess (4%)', inr(t.cess)) : null}
        {row(
          t.total !== t.slabTax - t.rebate + t.surcharge + t.cess ? 'Tax for the year (to the nearest ₹10)' : 'Tax for the year',
          inr(t.total),
          true,
        )}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, paddingBottom: 48, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  item: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm },
  pill: { paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill },
  strong: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm, marginTop: space.xs },
});
