import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { today } from '@/domain/dates';
import { formatINR, paiseToInput } from '@/domain/money';
import type { Regime } from '@/domain/tax';
import { taxRulesFor, type AgeBand } from '@/domain/tax-rules';
import { rescheduleReminders } from '@/platform/reminders';
import {
  AUTO_KEYS,
  autoItems,
  deleteTaxProfile,
  EMPTY_PROFILE,
  financialYear,
  getTaxProfile,
  saveTaxProfile,
  taxHints,
  type AutoKey,
  type TaxProfile,
} from '@/repos/tax';
import { listMembers } from '@/repos/setup';
import { Choice, Field, Note, parseAmount } from '@/ui/calc-kit';
import { useHideAmounts, useStore } from '@/ui/data';
import { Button, Callout, Hint, Section, ToggleRow } from '@/ui/kit';
import { goBack } from '@/ui/nav';
import { useTokens } from '@/ui/theme';
import { layout, space } from '@/ui/tokens';

type AmountKey =
  | 'salary'
  | 'basic'
  | 'hra'
  | 'professionalTax'
  | 'employerNps'
  | 'otherIncome'
  | 'savingsInterest'
  | 'rentReceived'
  | 'extra80C'
  | 'parentsHealth'
  | 'checkup'
  | 'otherDeductions'
  | 'taxPaid';

const AMOUNT_KEYS: AmountKey[] = [
  'salary',
  'basic',
  'hra',
  'professionalTax',
  'employerNps',
  'otherIncome',
  'savingsInterest',
  'rentReceived',
  'extra80C',
  'parentsHealth',
  'checkup',
  'otherDeductions',
  'taxPaid',
];

/** Rounded to the rupee for a quick-pick chip. */
const chipValue = (paise: number) => paiseToInput(Math.round(paise / 100) * 100);

export default function EditTax() {
  const store = useStore();
  const p = useTokens();
  const hidden = useHideAmounts();
  const params = useLocalSearchParams<{ id: string; year?: string }>();
  const todayISO = today();
  const fy = financialYear(todayISO, params.year ? Number(params.year) : undefined);
  const { rules } = taxRulesFor(fy.startYear);
  const member = listMembers(store).find((m) => m.id === params.id);
  const saved = getTaxProfile(store, params.id, fy.startYear);
  const start = saved?.profile ?? EMPTY_PROFILE;
  const found = useMemo(() => autoItems(store, params.id, fy, todayISO), [store, params.id, fy.startYear, todayISO]); // eslint-disable-line react-hooks/exhaustive-deps
  const hints = useMemo(() => taxHints(store, params.id, fy, todayISO), [store, params.id, fy.startYear, todayISO]); // eslint-disable-line react-hooks/exhaustive-deps
  const inr = (p: number) => (hidden ? '₹ ••••' : formatINR(p));

  const [age, setAge] = useState<AgeBand>(start.age);
  const [declared, setDeclared] = useState<Regime | null>(start.declared);
  const [metro, setMetro] = useState(start.metro);
  const [parentsSenior, setParentsSenior] = useState(start.parentsSenior);
  const [amounts, setAmounts] = useState<Record<AmountKey, string>>(() => {
    const out = {} as Record<AmountKey, string>;
    for (const k of AMOUNT_KEYS) {
      const v = start[k];
      out[k] = v ? paiseToInput(v) : '';
    }
    return out;
  });
  const [overrides, setOverrides] = useState<Record<AutoKey, string>>(() => {
    const out = {} as Record<AutoKey, string>;
    for (const k of AUTO_KEYS) {
      const v = start.overrides[k];
      out[k] = v === undefined ? '' : paiseToInput(v);
    }
    return out;
  });
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!member) return null;
  const set = (k: AmountKey) => (v: string) => setAmounts((a) => ({ ...a, [k]: v }));
  const field = (k: AmountKey, label: string, hint?: string, chips?: { label: string; value: string }[]) => (
    <Field label={label} prefix="₹" value={amounts[k]} onChange={set(k)} hint={hint} chips={chips} />
  );

  function save() {
    const values = {} as Record<AmountKey, number>;
    for (const k of AMOUNT_KEYS) {
      const s = amounts[k].trim();
      const p = s ? parseAmount(s) : 0;
      if (p === null) return setError('Enter amounts like 12,50,000 or 25000.');
      values[k] = p;
    }
    const ov: TaxProfile['overrides'] = {};
    for (const k of AUTO_KEYS) {
      const s = overrides[k].trim();
      if (!s) continue;
      const p = parseAmount(s);
      if (p === null) return setError('Enter amounts like 12,50,000 or 25000.');
      ov[k] = p;
    }
    if (!values.salary && !values.otherIncome && !values.rentReceived) return setError('Enter the gross salary, or other income.');
    const profile: TaxProfile = {
      ...values,
      basic: amounts.basic.trim() ? values.basic : null,
      age,
      declared,
      metro,
      parentsSenior,
      overrides: ov,
    };
    try {
      saveTaxProfile(store, params.id, fy.startYear, profile);
      rescheduleReminders(store).catch(() => undefined);
      if (saved?.from === 'this') goBack();
      else router.replace({ pathname: '/tax/member', params: { id: params.id, year: String(fy.startYear) } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const foundText = (k: AutoKey) => {
    const f = found.find((x) => x.key === k)!;
    if (!f.paid && !f.due) return 'Nothing found in your records. Leave empty for none.';
    const parts = [`Found ${inr(f.paid + f.due)}`];
    if (f.due && fy.current) parts.push(`(${inr(f.due)} still due by 31 March)`);
    if (f.sources.length) parts.push(`from ${f.sources.join(', ')}`);
    return `${parts.join(' ')}. Leave empty to use it.`;
  };
  const override = (k: AutoKey, label: string, extra?: string) => (
    <Field
      key={k}
      label={label}
      prefix="₹"
      value={overrides[k]}
      onChange={(v) => setOverrides((o) => ({ ...o, [k]: v }))}
      hint={`${foundText(k)}${extra ? ` ${extra}` : ''}`}
    />
  );

  const takeHomeChip =
    hints.takeHomeYear > 0 && !hidden
      ? [{ label: `Take-home × 12: ${formatINR(hints.takeHomeYear, { compact: true })}`, value: chipValue(hints.takeHomeYear) }]
      : undefined;
  const interestFound = hints.interest + hints.dividends;

  return (
    <ScrollView contentContainerStyle={styles.screen} style={{ backgroundColor: p.bg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `${member.name}: tax ${fy.label}` }} />
      {saved?.from === 'last' ? (
        <Callout tone="brand" icon="history" title="Filled in from last year" body="Update the salary and anything that changed, then save." />
      ) : null}

      <Section title="About you">
        <Choice
          label="Age during the year"
          value={age}
          onChange={setAge}
          options={[
            { label: 'Under 60', value: 'below60' },
            { label: '60–79', value: 'senior' },
            { label: '80 or more', value: 'super' },
          ]}
        />
        <Choice<'new' | 'old' | 'unsure'>
          label="Regime your employer deducts tax under"
          value={declared ?? 'unsure'}
          onChange={(v) => setDeclared(v === 'unsure' ? null : v)}
          options={[
            { label: 'Not sure', value: 'unsure' },
            { label: 'New (the default)', value: 'new' },
            { label: 'Old', value: 'old' },
          ]}
        />
      </Section>

      <Section title="Salary for the year">
        {field(
          'salary',
          'Gross salary',
          hints.takeHome
            ? `From Form 16 or payslip × 12, before any deductions. Your take-home salary recorded this year is ${inr(hints.takeHome)} over ${hints.takeHomeMonths} month${hints.takeHomeMonths === 1 ? '' : 's'}; gross is higher (it includes EPF, tax and professional tax).`
            : 'From Form 16, or your monthly gross on the payslip × 12, before any deductions.',
          takeHomeChip,
        )}
        {field('basic', 'Basic + DA (optional)', 'Needed for the HRA exemption and the employer NPS limit.')}
        {field('hra', 'HRA received', 'The house rent allowance in your salary for the year.')}
        <ToggleRow
          title="Living in a metro"
          description={`${rules.hraMetroCities.join(', ')}: HRA up to 50% of basic instead of 40%.`}
          value={metro}
          onValueChange={setMetro}
        />
        {override('rent', 'Rent paid for the year', 'Used for HRA. Rent over ₹1 lakh a year needs your landlord’s PAN.')}
        {field('professionalTax', 'Professional tax', 'Deducted by your employer in most states; up to ₹2,500 a year.', [
          { label: '₹2,500', value: '2500' },
        ])}
        {field('employerNps', 'Employer’s NPS contribution', 'If your employer pays into NPS for you (80CCD(2)): allowed in both regimes.')}
      </Section>

      <Section title="Other income">
        {field(
          'otherIncome',
          'Interest, dividends and other income',
          interestFound
            ? `Recorded this year: ${inr(interestFound)} of interest and dividends.`
            : 'FD and savings interest, dividends, freelance income taxed at slab rates.',
          interestFound && !hidden ? [{ label: `Use ${formatINR(interestFound, { compact: true })}`, value: chipValue(interestFound) }] : undefined,
        )}
        {field(
          'savingsInterest',
          age === 'below60' ? '…of which savings account interest' : '…of which bank and post-office interest',
          age === 'below60' ? 'Up to ₹10,000 is deductible (80TTA).' : 'Up to ₹50,000 is deductible for seniors (80TTB).',
        )}
        {field(
          'rentReceived',
          'Rent received',
          hints.rentReceived
            ? `Recorded this year: ${inr(hints.rentReceived)}. 30% is deducted for repairs.`
            : 'From a house you let out. 30% is deducted for repairs.',
          hints.rentReceived && !hidden
            ? [{ label: `Use ${formatINR(hints.rentReceived, { compact: true })}`, value: chipValue(hints.rentReceived) }]
            : undefined,
        )}
      </Section>

      <Section title="80C, 80D and loans">
        <Note icon="auto-fix">Worked out from your records. Type an amount only to replace what was found, e.g. EPF from your payslip.</Note>
        {override('epf', 'EPF / VPF: your share', 'EPF deducted from salary isn’t in your records: use the yearly figure from your payslip.')}
        {override('ppf', 'PPF')}
        {override('taxSaver', 'ELSS, tax-saver FD, NSC, SSY')}
        {override('lifePremiums', 'Life insurance premiums')}
        {override('homePrincipal', 'Home loan principal')}
        {field(
          'extra80C',
          'Other 80C: children’s tuition fees, stamp duty…',
          'Tuition fees for up to two children, stamp duty on a new home, and other 80C items.',
        )}
        {override('nps', 'NPS: your own contribution', 'Up to ₹50,000 extra (80CCD(1B)); anything above joins 80C.')}
        {override('healthPremiums', 'Health insurance: you, spouse, children', 'Employer group cover is left out.')}
        {field('parentsHealth', 'Health insurance for parents')}
        <ToggleRow
          title="A parent is 60 or older"
          description="Raises the parents’ limit from ₹25,000 to ₹50,000."
          value={parentsSenior}
          onValueChange={setParentsSenior}
        />
        {field('checkup', 'Preventive health check-ups', 'Up to ₹5,000, within the 80D limit.')}
        {override('homeInterest', 'Home loan interest (self-occupied)', 'Up to ₹2 lakh (24(b)), old regime only.')}
        {override('educationInterest', 'Education loan interest', 'No limit (80E), for up to 8 years.')}
        {field(
          'otherDeductions',
          'Donations (80G) and other deductions',
          'Enter the deductible amount: 50% or 100% of the donation depending on the charity.',
        )}
      </Section>

      <Section title="Tax already paid">
        {field(
          'taxPaid',
          'TDS and advance tax for the year',
          'From your payslips (TDS so far) or Form 26AS / AIS.',
          hints.taxesRecorded && !hidden
            ? [{ label: `Taxes recorded: ${formatINR(hints.taxesRecorded, { compact: true })}`, value: chipValue(hints.taxesRecorded) }]
            : undefined,
        )}
      </Section>

      <View style={{ gap: space.md }}>
        <Hint error>{error}</Hint>
        <Button mode="contained" icon="scale-balance" onPress={save} style={{ alignSelf: 'stretch' }}>
          Save and compare
        </Button>
        {saved?.from === 'this' ? (
          <Button
            danger
            icon="delete-outline"
            style={{ alignSelf: 'center' }}
            onPress={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              deleteTaxProfile(store, params.id, fy.startYear);
              goBack();
            }}
          >
            {confirmDelete ? 'Tap again to remove' : `Remove ${fy.label} details`}
          </Button>
        ) : null}
      </View>
      <Note>Saved for your family and synced to your partner’s phone like other family settings.</Note>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: space.xxl, paddingBottom: 48, maxWidth: 640, width: '100%', alignSelf: 'center' },
});
