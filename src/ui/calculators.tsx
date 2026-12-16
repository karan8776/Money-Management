import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import {
  fdMaturity,
  fdPayout,
  futureCost,
  lumpSumGrowth,
  monthlyNeededFor,
  planFire,
  planRetirement,
  PPF_MAX_YEARLY,
  PPF_MIN_YEARLY,
  ppfMaturity,
  presentValue,
  rdMaturity,
  sipGrowth,
  type Compounding,
  type GrowthResult,
} from '@/domain/calculators';
import { today } from '@/domain/dates';
import { amortize, emiFor, yearlySchedule } from '@/domain/loans';
import { formatINR } from '@/domain/money';
import { averageMonthlyExpense } from '@/repos/goals';
import { netWorthSummary } from '@/repos/networth';

import { amountText, Choice, Field, GrowthBars, Legend, Note, parseAmount, parseNumber, ResultCard, YearTable } from './calc-kit';
import { StackedBar } from './charts';
import { Card } from './components';
import { Button } from './kit';
import { useTokens } from './theme';
import { dark, space, type } from './tokens';
import { useHideAmounts, useQuery } from './data';
import { formatMonths } from './format';

/** The calculators: definitions for the list screen and one component per calculator. */

export type CalculatorKey = 'sip' | 'step-up' | 'lumpsum' | 'fd' | 'rd' | 'ppf' | 'emi' | 'fire' | 'retirement' | 'inflation';

export interface CalculatorInfo {
  key: CalculatorKey;
  title: string;
  description: string;
  icon: string;
  group: 'Grow your money' | 'Safe savings' | 'Loans' | 'Plan ahead';
}

export const CALCULATORS: CalculatorInfo[] = [
  { key: 'sip', title: 'SIP', description: 'What a monthly investment grows to', icon: 'chart-line', group: 'Grow your money' },
  { key: 'step-up', title: 'Step-up SIP', description: 'Raise your SIP every year with your salary', icon: 'stairs-up', group: 'Grow your money' },
  { key: 'lumpsum', title: 'Lump sum', description: 'A one-time investment over the years', icon: 'cash-multiple', group: 'Grow your money' },
  { key: 'fd', title: 'Fixed deposit', description: 'Maturity value and interest payouts', icon: 'safe', group: 'Safe savings' },
  {
    key: 'rd',
    title: 'Recurring deposit',
    description: 'A fixed amount every month at a bank or post office',
    icon: 'piggy-bank-outline',
    group: 'Safe savings',
  },
  { key: 'ppf', title: 'PPF', description: 'Tax-free savings over 15 years', icon: 'shield-account-outline', group: 'Safe savings' },
  { key: 'emi', title: 'Loan EMI', description: 'EMI, total interest and the yearly schedule', icon: 'bank-outline', group: 'Loans' },
  { key: 'fire', title: 'FIRE number', description: 'How much is enough to stop working, and when', icon: 'fire', group: 'Plan ahead' },
  {
    key: 'retirement',
    title: 'Retirement corpus',
    description: 'What you need at retirement and the SIP to get there',
    icon: 'beach',
    group: 'Plan ahead',
  },
  { key: 'inflation', title: 'Inflation', description: 'Future cost and today’s value of money', icon: 'trending-up', group: 'Plan ahead' },
];

export function calculatorInfo(key: string): CalculatorInfo | undefined {
  return CALCULATORS.find((c) => c.key === key);
}

/** Whole rupees: estimates with paise read as false precision. */
const inr = (p: number) => formatINR(Math.round(p / 100) * 100);
const inrC = (p: number) => formatINR(p, { compact: true });
const yrs = (n: number) => `${n} yr${n === 1 ? '' : 's'}`;
const RETURN_CHIPS = ['8', '10', '12', '14'].map((v) => ({ label: `${v}%`, value: v }));
const YEAR_CHIPS = ['5', '10', '15', '20', '25'].map((v) => ({ label: yrs(Number(v)), value: v }));

function useChartWidth() {
  const { width } = useWindowDimensions();
  return Math.min(width, 720) - 32;
}

/** Last 3 months' average spending, rounded to ₹1,000 (empty when amounts are hidden or unknown). */
function useSpendingDefault(fallback: string): string {
  const hidden = useHideAmounts();
  const todayISO = today();
  const avg = useQuery((s) => averageMonthlyExpense(s, todayISO), [todayISO]);
  if (hidden || avg <= 0) return fallback;
  return amountText(Math.round(avg / 1_000_00) * 1_000_00);
}

function useInvestedDefault(): string {
  const hidden = useHideAmounts();
  const todayISO = today();
  const sum = useQuery((s) => netWorthSummary(s, todayISO), [todayISO]);
  const v = sum.investments - sum.property;
  if (hidden || v <= 0) return '0';
  return amountText(Math.round(v / 1_000_00) * 1_000_00);
}

function GrowthCard({ result, label, inflationYears }: { result: GrowthResult; label: string; inflationYears?: number }) {
  const width = useChartWidth();
  return (
    <>
      <ResultCard
        label={label}
        value={inr(result.value)}
        sub={inflationYears ? `About ${inrC(presentValue(result.value, 6, inflationYears))} in today’s money (6% inflation)` : undefined}
        rows={[
          ['Invested', inr(result.invested)],
          ['Gain', inr(result.gain)],
        ]}
      />
      <Card>
        <GrowthBars years={result.years} width={width} />
      </Card>
      <YearTable columns={['Year', 'Invested', 'Value']} rows={result.years.map((y) => [y.year, inrC(y.invested), inrC(y.value)])} />
    </>
  );
}

function Invalid({ text = 'Fill in every field to see the result.' }: { text?: string }) {
  return (
    <Card>
      <Note>{text}</Note>
    </Card>
  );
}

// -- grow --------------------------------------------------------------------------

function SipCalculator({ stepUp }: { stepUp: boolean }) {
  const [monthly, setMonthly] = useState('10,000');
  const [ret, setRet] = useState('12');
  const [years, setYears] = useState('15');
  const [step, setStep] = useState('10');
  const m = parseAmount(monthly);
  const r = parseNumber(ret);
  const y = parseNumber(years);
  const s = stepUp ? parseNumber(step) : 0;
  const ok = !!m && r !== null && !!y && y <= 50 && s !== null;
  const res = useMemo(() => (ok ? sipGrowth(m!, r!, y!, s!) : null), [ok, m, r, y, s]);
  const flat = useMemo(() => (ok && stepUp ? sipGrowth(m!, r!, y!, 0) : null), [ok, stepUp, m, r, y]);
  return (
    <>
      <Field label={stepUp ? 'Starting SIP' : 'Monthly SIP'} prefix="₹" value={monthly} onChange={setMonthly} />
      {stepUp ? (
        <Field
          label="Increase every year by"
          suffix="%"
          value={step}
          onChange={setStep}
          chips={['5', '10', '15'].map((v) => ({ label: `${v}%`, value: v }))}
          hint="Many people raise their SIP with each salary hike."
        />
      ) : null}
      <Field
        label="Expected return"
        suffix="% a year"
        value={ret}
        onChange={setRet}
        chips={RETURN_CHIPS}
        hint="Equity funds have returned 10–12% over long periods; nothing is guaranteed."
      />
      <Field label="For" suffix="years" value={years} onChange={setYears} chips={YEAR_CHIPS} integer />
      {res ? (
        <>
          <GrowthCard result={res} label={`Value after ${yrs(y!)}`} inflationYears={y!} />
          {flat ? (
            <Card>
              <Note icon="stairs-up">
                {`A flat ₹${monthly} SIP would grow to ${inrC(flat.value)}. Stepping up adds ${inrC(res.value - flat.value)}. Your SIP in the last year: ${inr(Math.round(m! * Math.pow(1 + s! / 100, Math.ceil(y!) - 1)))} a month.`}
              </Note>
            </Card>
          ) : null}
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

function LumpSumCalculator() {
  const [amount, setAmount] = useState('1,00,000');
  const [ret, setRet] = useState('12');
  const [years, setYears] = useState('10');
  const a = parseAmount(amount);
  const r = parseNumber(ret);
  const y = parseNumber(years);
  const ok = !!a && r !== null && !!y && y <= 60;
  const res = useMemo(() => (ok ? lumpSumGrowth(a!, r!, y!) : null), [ok, a, r, y]);
  return (
    <>
      <Field label="Invest once" prefix="₹" value={amount} onChange={setAmount} />
      <Field label="Expected return" suffix="% a year" value={ret} onChange={setRet} chips={RETURN_CHIPS} />
      <Field label="For" suffix="years" value={years} onChange={setYears} chips={YEAR_CHIPS} />
      {res ? (
        <>
          <GrowthCard result={res} label={`Value after ${yrs(y!)}`} inflationYears={y!} />
          <Card>
            <Note icon="lightbulb-on-outline">{`Money roughly doubles every ${(72 / Math.max(1, r!)).toFixed(1)} years at ${r}% (the rule of 72).`}</Note>
          </Card>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

// -- safe savings ----------------------------------------------------------------------

const MONTH_CHIPS = [6, 12, 24, 36, 60].map((m) => ({ label: m < 12 ? `${m} mo` : yrs(m / 12), value: String(m) }));

function FdCalculator() {
  const tk = useTokens();
  const [amount, setAmount] = useState('1,00,000');
  const [rate, setRate] = useState('7');
  const [months, setMonths] = useState('12');
  const [comp, setComp] = useState<Compounding>(4);
  const a = parseAmount(amount);
  const r = parseNumber(rate);
  const m = parseNumber(months);
  const ok = !!a && r !== null && !!m && m <= 120;
  const res = useMemo(() => (ok ? fdMaturity(a!, r!, m!, comp) : null), [ok, a, r, m, comp]);
  return (
    <>
      <Field label="Deposit" prefix="₹" value={amount} onChange={setAmount} />
      <Field label="Interest rate" suffix="% a year" value={rate} onChange={setRate} />
      <Field label="Tenure" suffix="months" value={months} onChange={setMonths} chips={MONTH_CHIPS} integer />
      <Choice
        label="Interest compounded"
        value={comp}
        onChange={setComp}
        options={[
          { label: 'Quarterly (usual)', value: 4 },
          { label: 'Monthly', value: 12 },
          { label: 'Half-yearly', value: 2 },
          { label: 'Yearly', value: 1 },
        ]}
      />
      {res ? (
        <>
          <ResultCard
            label={`Maturity value after ${formatMonths(m!)}`}
            value={inr(res.value)}
            rows={[
              ['Deposit', inr(res.invested)],
              ['Interest earned', inr(res.gain)],
              ['Effective yearly yield', `${((Math.pow(res.value / res.invested, 12 / m!) - 1) * 100).toFixed(2)}%`],
            ]}
          />
          <Card style={{ gap: space.md }}>
            <Text style={[type.titleSm, { color: tk.ink }]}>Prefer a regular income?</Text>
            <View style={{ flexDirection: 'row', gap: space.lg }}>
              <View style={{ flex: 1 }}>
                <Text style={[type.overline, { color: tk.inkMuted }]}>MONTHLY PAYOUT</Text>
                <Text style={[type.stat, { color: tk.ink, fontSize: 18 }]}>{inr(fdPayout(a!, r!, 12))}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[type.overline, { color: tk.inkMuted }]}>QUARTERLY PAYOUT</Text>
                <Text style={[type.stat, { color: tk.ink, fontSize: 18 }]}>{inr(fdPayout(a!, r!, 4))}</Text>
              </View>
            </View>
            <Note>
              FD interest is taxed at your income-tax slab, and banks deduct TDS above a yearly limit. Senior citizens usually get about 0.5% more.
            </Note>
          </Card>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

function RdCalculator() {
  const [monthly, setMonthly] = useState('5,000');
  const [rate, setRate] = useState('7');
  const [months, setMonths] = useState('24');
  const a = parseAmount(monthly);
  const r = parseNumber(rate);
  const m = parseNumber(months);
  const ok = !!a && r !== null && !!m && m <= 120;
  const res = useMemo(() => (ok ? rdMaturity(a!, r!, m!) : null), [ok, a, r, m]);
  return (
    <>
      <Field label="Every month" prefix="₹" value={monthly} onChange={setMonthly} />
      <Field label="Interest rate" suffix="% a year" value={rate} onChange={setRate} />
      <Field label="Tenure" suffix="months" value={months} onChange={setMonths} chips={MONTH_CHIPS.slice(1)} integer />
      {res ? (
        <>
          <ResultCard
            label={`Maturity value after ${formatMonths(m!)}`}
            value={inr(res.value)}
            rows={[
              ['Deposited', inr(res.invested)],
              ['Interest earned', inr(res.gain)],
            ]}
          />
          <Card>
            <Note>
              Each instalment earns interest compounded quarterly for the months it stays in, the way banks and the post office calculate RDs. Good
              for goals 1–3 years away.
            </Note>
          </Card>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

function PpfCalculator() {
  const [yearly, setYearly] = useState('1,50,000');
  const [rate, setRate] = useState('7.1');
  const [years, setYears] = useState<number>(15);
  const a = parseAmount(yearly);
  const r = parseNumber(rate);
  const limitError =
    a !== null && (a > PPF_MAX_YEARLY || a < PPF_MIN_YEARLY) ? `PPF takes ${inr(PPF_MIN_YEARLY)} to ${inr(PPF_MAX_YEARLY)} a year.` : null;
  const ok = !!a && r !== null && !limitError;
  const res = useMemo(() => (ok ? ppfMaturity(a!, r!, years) : null), [ok, a, r, years]);
  return (
    <>
      <Field
        label="Deposit every year"
        prefix="₹"
        value={yearly}
        onChange={setYearly}
        error={limitError}
        hint="Up to ₹1.5 lakh a year; it counts towards 80C in the old tax regime."
      />
      <Field label="Interest rate" suffix="% a year" value={rate} onChange={setRate} hint="Set by the government every quarter." />
      <Choice
        label="Keep it for"
        value={years}
        onChange={setYears}
        options={[
          { label: '15 years', value: 15 },
          { label: '20 (extended 5)', value: 20 },
          { label: '25 (extended 10)', value: 25 },
        ]}
      />
      {res ? (
        <>
          <GrowthCard result={res} label={`Maturity value after ${years} years`} inflationYears={years} />
          <Card>
            <Note>Deposit before 5 April each year to earn that year’s full interest. The interest and the maturity amount are tax-free.</Note>
          </Card>
        </>
      ) : (
        <Invalid text={limitError ?? undefined} />
      )}
    </>
  );
}

// -- loans -----------------------------------------------------------------------------

function EmiCalculator() {
  const [amount, setAmount] = useState('30,00,000');
  const [rate, setRate] = useState('8.5');
  const [years, setYears] = useState('20');
  const p = parseAmount(amount);
  const r = parseNumber(rate);
  const y = parseNumber(years);
  const ok = !!p && r !== null && r <= 60 && !!y && y <= 40;
  const res = useMemo(() => {
    if (!ok) return null;
    const emi = emiFor(p!, r!, y! * 12);
    const a = amortize(p!, r!, emi);
    return { emi, a, years: yearlySchedule(a.schedule) };
  }, [ok, p, r, y]);
  return (
    <>
      <Field label="Loan amount" prefix="₹" value={amount} onChange={setAmount} />
      <Field
        label="Interest rate"
        suffix="% a year"
        value={rate}
        onChange={setRate}
        hint="Home loans are usually 8–9.5%, car loans 9–11%, personal loans 11–16%."
      />
      <Field
        label="Tenure"
        suffix="years"
        value={years}
        onChange={setYears}
        chips={['3', '5', '10', '15', '20', '30'].map((v) => ({ label: yrs(Number(v)), value: v }))}
      />
      {res ? (
        <>
          <ResultCard
            label="EMI"
            value={`${inr(res.emi)} / month`}
            rows={[
              ['Total interest', inr(res.a.totalInterest)],
              ['Total paid', inr(res.a.totalPaid)],
            ]}
          >
            <View style={{ gap: 6 }}>
              <StackedBar
                parts={[
                  { value: p!, color: dark.chartTransfer },
                  { value: res.a.totalInterest, color: dark.chartExpense },
                ]}
              />
              <View style={{ flexDirection: 'row', gap: 16 }}>
                <Legend color={dark.chartTransfer} label={`Principal ${Math.round((p! / res.a.totalPaid) * 100)}%`} />
                <Legend color={dark.chartExpense} label={`Interest ${Math.round((res.a.totalInterest / res.a.totalPaid) * 100)}%`} />
              </View>
            </View>
          </ResultCard>
          <Card>
            <Note icon="lightbulb-on-outline">
              {`In year 1, ${Math.round((res.years[0].interest / (res.years[0].interest + res.years[0].principal)) * 100)}% of what you pay is interest. Prepaying early saves the most; the Debt planner shows how much for your own loans.`}
            </Note>
          </Card>
          <YearTable
            title="Repayment schedule"
            columns={['Year', 'Principal', 'Interest', 'Owed after']}
            rows={res.years.map((row) => [row.year, inrC(row.principal), inrC(row.interest), inrC(row.balance)])}
          />
          <Button icon="bank-minus" mode="tonal" onPress={() => router.push('/debts')} style={{ alignSelf: 'stretch' }}>
            Open the debt planner
          </Button>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

// -- plan ahead ------------------------------------------------------------------------

function FireCalculator() {
  const [age, setAge] = useState('30');
  const [expense, setExpense] = useState(useSpendingDefault('50,000'));
  const [withdraw, setWithdraw] = useState('3.5');
  const [inflation, setInflation] = useState('6');
  const [ret, setRet] = useState('11');
  const [saved, setSaved] = useState(useInvestedDefault());
  const [monthly, setMonthly] = useState('25,000');
  const v = {
    age: parseNumber(age),
    expense: parseAmount(expense),
    withdraw: parseNumber(withdraw),
    inflation: parseNumber(inflation),
    ret: parseNumber(ret),
    saved: parseAmount(saved || '0'),
    monthly: parseAmount(monthly || '0'),
  };
  const ok = Object.values(v).every((x) => x !== null) && v.withdraw! > 0 && v.expense! > 0 && v.age! < 100;
  const res = useMemo(
    () =>
      ok
        ? planFire({
            age: v.age!,
            monthlyExpense: v.expense!,
            withdrawalPct: v.withdraw!,
            inflationPct: v.inflation!,
            returnPct: v.ret!,
            saved: v.saved!,
            monthlyInvestment: v.monthly!,
          })
        : null,
    [ok, v.age, v.expense, v.withdraw, v.inflation, v.ret, v.saved, v.monthly],
  );
  return (
    <>
      <Field label="Your age" suffix="years" value={age} onChange={setAge} integer />
      <Field
        label="Monthly spending you want to keep"
        prefix="₹"
        value={expense}
        onChange={setExpense}
        hint="Prefilled from your last 3 months, when known."
      />
      <Field
        label="Safe withdrawal rate"
        suffix="% a year"
        value={withdraw}
        onChange={setWithdraw}
        chips={['3', '3.5', '4'].map((x) => ({ label: `${x}%`, value: x }))}
        hint="The share of the corpus you spend in the first year. With India’s higher inflation, 3–3.5% is safer than the US rule of 4%."
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Field label="Inflation" suffix="%" value={inflation} onChange={setInflation} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Return" suffix="%" value={ret} onChange={setRet} />
        </View>
      </View>
      <Field label="Invested so far" prefix="₹" value={saved} onChange={setSaved} hint="Prefilled with your investments (without property)." />
      <Field label="You invest every month" prefix="₹" value={monthly} onChange={setMonthly} hint="Assumed to rise with inflation each year." />
      {res ? (
        <>
          <ResultCard
            label="Your FIRE number (today’s money)"
            value={inr(res.fireNumberToday)}
            sub={`${res.multiple} × your yearly spending of ${inrC(v.expense! * 12)}`}
            rows={
              res.months !== null
                ? [
                    ['Financially free at', res.months === 0 ? 'Now' : `Age ${res.fireAge}`],
                    ['In', res.months === 0 ? '—' : formatMonths(res.months)],
                    ['Corpus needed then', inrC(res.fireNumberThen)],
                  ]
                : []
            }
          />
          <Card>
            <Note icon={res.months === null ? 'alert-outline' : 'lightbulb-on-outline'}>
              {res.months === null
                ? 'At this pace you don’t get there within 60 years. Invest more each month, or plan for lower spending.'
                : res.months === 0
                  ? 'Your investments already cover your spending at this withdrawal rate. Keep 1–2 years of expenses in safe options before you stop working.'
                  : `Keep health insurance and an emergency fund separate: the FIRE number only pays for everyday spending.`}
            </Note>
          </Card>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

function RetirementCalculator() {
  const [age, setAge] = useState('30');
  const [retireAge, setRetireAge] = useState('60');
  const [life, setLife] = useState('85');
  const [expense, setExpense] = useState(useSpendingDefault('50,000'));
  const [inflation, setInflation] = useState('6');
  const [before, setBefore] = useState('11');
  const [after, setAfter] = useState('7');
  const [saved, setSaved] = useState('0');
  const v = {
    age: parseNumber(age),
    retireAge: parseNumber(retireAge),
    life: parseNumber(life),
    expense: parseAmount(expense),
    inflation: parseNumber(inflation),
    before: parseNumber(before),
    after: parseNumber(after),
    saved: parseAmount(saved || '0'),
  };
  const filled = Object.values(v).every((x) => x !== null);
  const orderError =
    filled && !(v.age! < v.retireAge! && v.retireAge! < v.life! && v.life! <= 110)
      ? 'Ages should go: your age < retirement age < plan-till age.'
      : null;
  const ok = filled && !orderError && v.expense! > 0;
  const res = useMemo(
    () =>
      ok
        ? planRetirement({
            age: v.age!,
            retireAge: v.retireAge!,
            lifeExpectancy: v.life!,
            monthlyExpense: v.expense!,
            inflationPct: v.inflation!,
            returnBeforePct: v.before!,
            returnAfterPct: v.after!,
            saved: v.saved!,
          })
        : null,
    [ok, v.age, v.retireAge, v.life, v.expense, v.inflation, v.before, v.after, v.saved],
  );
  return (
    <>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Field label="Age now" value={age} onChange={setAge} integer />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Retire at" value={retireAge} onChange={setRetireAge} integer />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Plan till" value={life} onChange={setLife} integer />
        </View>
      </View>
      <Field
        label="Monthly spending today"
        prefix="₹"
        value={expense}
        onChange={setExpense}
        hint="Prefilled from your last 3 months, when known. Leave out EMIs that end before you retire."
      />
      <Field label="Inflation" suffix="% a year" value={inflation} onChange={setInflation} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Field label="Return until then" suffix="%" value={before} onChange={setBefore} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Return after" suffix="%" value={after} onChange={setAfter} />
        </View>
      </View>
      <Field label="Saved for retirement already" prefix="₹" value={saved} onChange={setSaved} hint="EPF, PPF, NPS and funds kept for retirement." />
      {res ? (
        <>
          <ResultCard
            label={`Needed at ${v.retireAge}`}
            value={inr(res.corpus)}
            sub={`To spend ${inrC(res.expenseAtRetirement)} a month then (today’s ${inrC(v.expense!)} after ${res.yearsToRetire} years of inflation), for ${res.yearsInRetirement} years.`}
            rows={[
              ['Your savings grow to', inrC(res.savedGrowsTo)],
              ['Still needed', inrC(res.gap)],
              ['Monthly SIP needed', res.gap ? inr(res.monthlyNeeded) : '₹0'],
            ]}
          />
          <Card>
            <Note icon="lightbulb-on-outline">
              {!res.gap
                ? 'Your current savings should be enough. Review once a year.'
                : res.yearsToRetire > 5
                  ? `Waiting 5 years to start would need ${inr(monthlyNeededFor(res.gap, (res.yearsToRetire - 5) * 12, v.before!))} a month instead. Starting early matters most. Add a retirement goal under Goals to track it.`
                  : 'Add a retirement goal under Goals to track it.'}
            </Note>
          </Card>
        </>
      ) : (
        <Invalid text={orderError ?? undefined} />
      )}
    </>
  );
}

function InflationCalculator() {
  const [amount, setAmount] = useState('1,00,000');
  const [inflation, setInflation] = useState('6');
  const [years, setYears] = useState('10');
  const a = parseAmount(amount);
  const i = parseNumber(inflation);
  const y = parseNumber(years);
  const ok = !!a && i !== null && y !== null && y <= 100;
  return (
    <>
      <Field label="Amount" prefix="₹" value={amount} onChange={setAmount} />
      <Field
        label="Inflation"
        suffix="% a year"
        value={inflation}
        onChange={setInflation}
        chips={['4', '6', '8', '10'].map((v) => ({ label: `${v}%`, value: v }))}
        hint="Prices overall rise about 5–6% a year in India; education and healthcare 8–10%."
      />
      <Field label="Years" suffix="years" value={years} onChange={setYears} chips={YEAR_CHIPS} />
      {ok ? (
        <>
          <ResultCard
            label={`Will cost in ${yrs(y!)}`}
            value={inr(futureCost(a!, i!, y!))}
            sub={`${inr(a!)} received ${yrs(y!)} from now is worth only ${inr(presentValue(a!, i!, y!))} today.`}
          />
          <YearTable
            title="Over the years"
            columns={['Years', 'Will cost', 'Worth today']}
            rows={[1, 5, 10, 15, 20, 25, 30].map((n) => [n, inrC(futureCost(a!, i!, n)), inrC(presentValue(a!, i!, n))])}
          />
          <Card>
            <Note icon="lightbulb-on-outline">{`Prices double in about ${(72 / Math.max(0.1, i!)).toFixed(0)} years at ${i}%. Money in a savings account earning less than inflation loses value every year.`}</Note>
          </Card>
        </>
      ) : (
        <Invalid />
      )}
    </>
  );
}

export function Calculator({ kind }: { kind: CalculatorKey }) {
  switch (kind) {
    case 'sip':
      return <SipCalculator stepUp={false} />;
    case 'step-up':
      return <SipCalculator stepUp />;
    case 'lumpsum':
      return <LumpSumCalculator />;
    case 'fd':
      return <FdCalculator />;
    case 'rd':
      return <RdCalculator />;
    case 'ppf':
      return <PpfCalculator />;
    case 'emi':
      return <EmiCalculator />;
    case 'fire':
      return <FireCalculator />;
    case 'retirement':
      return <RetirementCalculator />;
    case 'inflation':
      return <InflationCalculator />;
  }
}
