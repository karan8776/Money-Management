import {
  corpusForIncome,
  fdMaturity,
  fdPayout,
  futureCost,
  lumpSumGrowth,
  monthlyNeededFor,
  planFire,
  planRetirement,
  ppfMaturity,
  presentValue,
  rdMaturity,
  sipGrowth,
} from './calculators';
import { amortize, cardMinimum, emiFor, monthsToRepay, payoff, simulatePrepayment, yearlySchedule, type Debt } from './loans';
import { sipFutureValue } from './money';

const rupees = (p: number) => Math.round(p / 100);

describe('loans', () => {
  it('computes the EMI banks quote', () => {
    // ₹50 lakh home loan at 8.5% for 20 years: ₹43,391.16 → ₹43,392.
    expect(emiFor(50_00_000_00, 8.5, 240)).toBe(43_392_00);
    expect(emiFor(1_20_000_00, 0, 12)).toBe(10_000_00);
    expect(emiFor(0, 10, 12)).toBe(0);
  });

  it('amortizes to zero in the loan term, with a smaller last payment', () => {
    const emi = emiFor(10_00_000_00, 9, 60);
    const a = amortize(10_00_000_00, 9, emi);
    expect(a.months).toBe(60);
    expect(a.schedule[59].balance).toBe(0);
    expect(a.schedule[59].payment).toBeLessThanOrEqual(emi);
    // First month: interest = 10L × 9% / 12 = ₹7,500.
    expect(a.schedule[0].interest).toBe(7_500_00);
    expect(a.totalPaid).toBe(10_00_000_00 + a.totalInterest);
    expect(rupees(a.totalInterest)).toBeGreaterThan(2_45_000);
    expect(rupees(a.totalInterest)).toBeLessThan(2_46_000);
    const years = yearlySchedule(a.schedule);
    expect(years).toHaveLength(5);
    expect(years.reduce((s, y) => s + y.principal, 0)).toBe(10_00_000_00);
  });

  it('says when an EMI never repays the loan', () => {
    expect(monthsToRepay(10_00_000_00, 12, 9_000_00)).toBeNull(); // interest alone is ₹10,000
    expect(monthsToRepay(10_00_000_00, 12, 10_000_00)).toBeNull();
    expect(monthsToRepay(0, 12, 10_000_00)).toBe(0);
  });

  it('shows what a prepayment saves, by cutting tenure or EMI', () => {
    const balance = 30_00_000_00;
    const emi = emiFor(balance, 8.5, 180);
    const tenure = simulatePrepayment({ balance, ratePct: 8.5, emi, lumpSum: 3_00_000_00, extraMonthly: 0, mode: 'tenure' });
    expect(tenure.before.months).toBe(180);
    expect(tenure.after.months).toBeLessThan(180);
    expect(tenure.monthsSaved).toBe(180 - tenure.after.months!);
    expect(tenure.interestSaved).toBeGreaterThan(3_00_000_00); // saves more than the prepayment itself
    expect(tenure.after.emi).toBe(emi);

    const lower = simulatePrepayment({ balance, ratePct: 8.5, emi, lumpSum: 3_00_000_00, extraMonthly: 0, mode: 'emi' });
    expect(lower.after.months).toBe(180);
    expect(lower.after.emi).toBeLessThan(emi);
    expect(lower.interestSaved).toBeGreaterThan(0);
    // Cutting tenure saves more interest than cutting the EMI.
    expect(tenure.interestSaved).toBeGreaterThan(lower.interestSaved);

    const extra = simulatePrepayment({ balance, ratePct: 8.5, emi, lumpSum: 0, extraMonthly: 5_000_00, mode: 'tenure' });
    expect(extra.after.emi).toBe(emi + 5_000_00);
    expect(extra.monthsSaved).toBeGreaterThan(24);
  });

  it('clears the loan when the prepayment covers it', () => {
    const r = simulatePrepayment({ balance: 1_00_000_00, ratePct: 10, emi: 5_000_00, lumpSum: 2_00_000_00, extraMonthly: 0, mode: 'emi' });
    expect(r.after.months).toBe(0);
    expect(r.after.emi).toBe(0);
    expect(r.after.interest).toBe(0);
  });

  it('assumes 5% (at least ₹500) for a credit card without a payment', () => {
    expect(cardMinimum(1_00_000_00)).toBe(5_000_00);
    expect(cardMinimum(4_000_00)).toBe(500_00);
    expect(cardMinimum(300_00)).toBe(300_00);
    expect(cardMinimum(0)).toBe(0);
  });
});

describe('payoff strategies', () => {
  const debts: Debt[] = [
    { id: 'card', name: 'Card', balance: 80_000_00, ratePct: 42, minPayment: 4_000_00 },
    { id: 'personal', name: 'Personal loan', balance: 3_00_000_00, ratePct: 14, minPayment: 10_000_00 },
    { id: 'car', name: 'Car loan', balance: 40_000_00, ratePct: 9, minPayment: 5_000_00 },
  ];

  it('avalanche pays the costliest debt first and saves the most interest', () => {
    const av = payoff(debts, 30_000_00, 'avalanche');
    const sb = payoff(debts, 30_000_00, 'snowball');
    const min = payoff(debts, 30_000_00, 'minimum');
    expect(av.order[0].id).toBe('card');
    expect(sb.order[0].id).toBe('car');
    expect(av.totalInterest).toBeLessThan(sb.totalInterest);
    expect(sb.totalInterest).toBeLessThan(min.totalInterest);
    expect(av.months!).toBeLessThan(min.months!);
    expect(av.order).toHaveLength(3);
    expect(av.balances[0]).toBe(4_20_000_00);
    expect(av.balances[av.balances.length - 1]).toBe(0);
    expect(min.monthly).toBe(19_000_00);
  });

  it('never pays less than the minimums', () => {
    const r = payoff(debts, 1_000_00, 'avalanche');
    expect(r.monthly).toBe(19_000_00);
    expect(r.months).not.toBeNull();
  });

  it('reports a debt that only grows', () => {
    const r = payoff([{ id: 'x', name: 'X', balance: 1_00_000_00, ratePct: 36, minPayment: 2_000_00 }], 0, 'avalanche');
    expect(r.months).toBeNull();
  });

  it('matches a single loan amortization', () => {
    const emi = emiFor(5_00_000_00, 10, 36);
    const r = payoff([{ id: 'l', name: 'L', balance: 5_00_000_00, ratePct: 10, minPayment: emi }], emi, 'avalanche');
    const a = amortize(5_00_000_00, 10, emi);
    expect(r.months).toBe(a.months);
    expect(r.totalInterest).toBe(a.totalInterest);
  });
});

describe('calculators', () => {
  it('SIP and step-up SIP', () => {
    const sip = sipGrowth(10_000_00, 12, 10);
    expect(sip.value).toBe(sipFutureValue(10_000_00, 12, 10));
    expect(rupees(sip.value)).toBe(23_23_391);
    expect(sip.invested).toBe(12_00_000_00);
    expect(sip.years).toHaveLength(10);
    expect(sip.years[9].value).toBe(sip.value);

    const step = sipGrowth(10_000_00, 12, 10, 10);
    // Year 2's SIP is ₹11,000 a month.
    expect(step.years[1].invested - step.years[0].invested).toBe(1_32_000_00);
    expect(step.value).toBeGreaterThan(sip.value);
    expect(rupees(step.invested)).toBe(19_12_491);
  });

  it('lump sum', () => {
    const l = lumpSumGrowth(1_00_000_00, 12, 10);
    expect(rupees(l.value)).toBe(3_10_585);
    expect(l.gain).toBe(l.value - 1_00_000_00);
  });

  it('FD compounds quarterly', () => {
    expect(rupees(fdMaturity(1_00_000_00, 7, 12).value)).toBe(1_07_186);
    expect(rupees(fdMaturity(1_00_000_00, 7, 12, 1).value)).toBe(1_07_000);
    expect(fdPayout(1_00_000_00, 7.2, 12)).toBe(600_00);
  });

  it('RD uses quarterly compounding per instalment', () => {
    const rd = rdMaturity(5_000_00, 7, 12);
    expect(rd.invested).toBe(60_000_00);
    expect(rupees(rd.value)).toBeGreaterThan(62_200);
    expect(rupees(rd.value)).toBeLessThan(62_400);
  });

  it('PPF over 15 years', () => {
    const p = ppfMaturity(1_50_000_00, 7.1);
    expect(rupees(p.value)).toBe(40_68_209);
    expect(p.invested).toBe(22_50_000_00);
    expect(p.years).toHaveLength(15);
  });

  it('inflation both ways', () => {
    expect(rupees(futureCost(1_00_000_00, 6, 10))).toBe(1_79_085);
    expect(rupees(presentValue(1_00_00_000_00, 6, 20))).toBe(31_18_047);
  });

  it('retirement corpus', () => {
    // With returns equal to inflation the corpus is simply months × expense.
    expect(corpusForIncome(50_000_00, 300, 6, 6)).toBe(50_000_00 * 300);
    expect(corpusForIncome(50_000_00, 300, 6, 8)).toBeLessThan(50_000_00 * 300);

    const r = planRetirement({
      age: 35,
      retireAge: 60,
      lifeExpectancy: 85,
      monthlyExpense: 50_000_00,
      inflationPct: 6,
      returnBeforePct: 11,
      returnAfterPct: 7,
      saved: 10_00_000_00,
    });
    expect(r.yearsToRetire).toBe(25);
    expect(r.yearsInRetirement).toBe(25);
    expect(rupees(r.expenseAtRetirement)).toBe(2_14_594);
    expect(r.corpus).toBeGreaterThan(5_00_00_000_00);
    expect(r.gap).toBe(r.corpus - r.savedGrowsTo);
    expect(monthlyNeededFor(r.gap, 300, 11)).toBe(r.monthlyNeeded);
    expect(r.monthlyNeeded).toBeGreaterThan(0);
  });

  it('FIRE number and when you get there', () => {
    const f = planFire({ age: 30, monthlyExpense: 50_000_00, withdrawalPct: 4, inflationPct: 6, returnPct: 12, saved: 20_00_000_00, monthlyInvestment: 1_00_000_00 });
    expect(f.fireNumberToday).toBe(1_50_00_000_00);
    expect(f.multiple).toBe(25);
    expect(f.months).not.toBeNull();
    expect(f.fireAge).toBeGreaterThan(30);
    expect(f.fireNumberThen).toBeGreaterThan(f.fireNumberToday);

    const already = planFire({ age: 50, monthlyExpense: 10_000_00, withdrawalPct: 4, inflationPct: 6, returnPct: 10, saved: 1_00_00_000_00, monthlyInvestment: 0 });
    expect(already.months).toBe(0);
    expect(already.fireAge).toBe(50);

    const never = planFire({ age: 30, monthlyExpense: 1_00_000_00, withdrawalPct: 4, inflationPct: 7, returnPct: 6, saved: 0, monthlyInvestment: 1_000_00 });
    expect(never.months).toBeNull();
  });
});
