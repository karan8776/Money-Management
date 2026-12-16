import { and, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';

import { categories, transactions, type Account, type TxSource } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, addMonths, type ISODate } from '@/domain/dates';
import { amortize, cardMinimum, monthInterest, payoff, type Debt } from '@/domain/loans';
import { periodFor, shiftPeriod } from '@/domain/period';
import { newId } from '@/lib/ids';

import { accountBalances, accountById, periodTotals } from './reports';
import { monthStartDay } from './setup';

/**
 * Debt planner: loans and credit cards, EMIs split into interest and principal, payoff dates.
 * What is owed is the account's balance; EMIs are recorded as a principal transfer into the loan
 * plus an interest expense (`<id>` and `<id>-i`), so the balance falls by the principal only.
 */

export const EMI_CATEGORY_ID = 'cat-emi';

/** The suffix of the interest half of a loan payment. */
const INTEREST_SUFFIX = '-i';

export interface DebtView {
  account: Account;
  /** What is owed now (positive). */
  owed: number;
  ratePct: number | null;
  /** Monthly payment used for planning: the EMI, the card payment, or the assumed card minimum. */
  payment: number | null;
  paymentAssumed: boolean;
  /** Months to repay at `payment`; null when unknown or never. */
  months: number | null;
  payoffDate: ISODate | null;
  interestLeft: number | null;
  /** Whole percent of the original loan repaid, when the loan amount is known. */
  paidPct: number | null;
  /** A loan without its rate or EMI can't be planned yet. */
  needsDetails: boolean;
  /** The payment doesn't even cover the monthly interest. */
  neverRepaid: boolean;
}

function view(a: Account, balance: number, todayISO: ISODate): DebtView {
  const owed = Math.max(0, -balance);
  const ratePct = a.rateBp === null ? null : a.rateBp / 100;
  const card = a.type === 'credit_card';
  const assumed = card && !a.emi;
  const payment = a.emi ? a.emi : card ? cardMinimum(owed) : null;
  const plan = ratePct !== null && payment ? amortize(owed, ratePct, payment, { keepSchedule: false }) : null;
  const months = plan?.months ?? null;
  return {
    account: a,
    owed,
    ratePct,
    payment,
    paymentAssumed: assumed,
    months,
    payoffDate: months === null ? null : addMonths(todayISO, months),
    interestLeft: plan && plan.months !== null ? plan.totalInterest : null,
    paidPct: a.loanAmount && a.loanAmount > 0 ? Math.max(0, Math.min(100, Math.floor(((a.loanAmount - owed) / a.loanAmount) * 100))) : null,
    needsDetails: ratePct === null || !payment,
    neverRepaid: !!plan && plan.months === null && owed > 0,
  };
}

export interface DebtSummary {
  /** Loans with money owed. */
  loans: DebtView[];
  /** Cards that carry a balance (an interest rate is set) and have money owed. */
  cards: DebtView[];
  /** Card dues assumed to be paid in full (no rate set): they cost no interest. */
  cardDues: number;
  /** Everything owed on loans and cards. */
  owed: number;
  /** EMIs of all loans. */
  monthlyEmi: number;
  /** Average monthly income over the last three complete months (0 when unknown). */
  avgIncome: number;
  /** EMIs as a whole percent of income, or null without income. */
  emiToIncomePct: number | null;
  /** Debts with enough details to plan. */
  plannable: Debt[];
  /** Debt-free at today's payments; null when some debt never gets repaid or none is plannable. */
  debtFreeMonths: number | null;
  interestLeft: number;
}

export function debtViews(store: Store, todayISO: ISODate): DebtView[] {
  return accountBalances(store)
    .filter((b) => b.account.type === 'loan' || b.account.type === 'credit_card')
    .map((b) => view(b.account, b.balance, todayISO));
}

export function debtSummary(store: Store, todayISO: ISODate): DebtSummary {
  const all = debtViews(store, todayISO);
  const loans = all.filter((d) => d.account.type === 'loan' && d.owed > 0);
  const cards = all.filter((d) => d.account.type === 'credit_card' && d.owed > 0 && d.ratePct !== null && d.ratePct > 0);
  const cardDues = all
    .filter((d) => d.account.type === 'credit_card' && d.owed > 0 && !cards.includes(d))
    .reduce((s, d) => s + d.owed, 0);
  const planned = [...loans, ...cards];
  const plannable: Debt[] = planned
    .filter((d) => !d.needsDetails)
    .map((d) => ({ id: d.account.id, name: d.account.name, balance: d.owed, ratePct: d.ratePct!, minPayment: d.payment! }));
  const monthlyEmi = loans.reduce((s, d) => s + (d.account.emi ?? 0), 0);
  const avgIncome = averageMonthlyIncome(store, todayISO);
  const baseline = plannable.length ? payoff(plannable, 0, 'minimum') : null;
  return {
    loans,
    cards,
    cardDues,
    owed: planned.reduce((s, d) => s + d.owed, 0) + cardDues,
    monthlyEmi,
    avgIncome,
    emiToIncomePct: avgIncome > 0 ? Math.round((monthlyEmi / avgIncome) * 100) : null,
    plannable,
    debtFreeMonths: baseline && plannable.length === planned.length ? baseline.months : null,
    interestLeft: baseline?.totalInterest ?? 0,
  };
}

/** Average monthly income over the last three complete months that had any. */
export function averageMonthlyIncome(store: Store, todayISO: ISODate): number {
  const startDay = monthStartDay(store);
  const current = periodFor(todayISO, startDay);
  const totals = [1, 2, 3].map((n) => periodTotals(store, shiftPeriod(current, -n, startDay)).income).filter((v) => v > 0);
  if (!totals.length) return 0;
  return Math.round(totals.reduce((a, b) => a + b, 0) / totals.length);
}

// -- payments ------------------------------------------------------------------------

function balanceOn(store: Store, accountId: string, date: ISODate): number {
  return accountBalances(store, date).find((x) => x.account.id === accountId)?.balance ?? 0;
}

function owedOn(store: Store, loanId: string, date: ISODate): number {
  return Math.max(0, -balanceOn(store, loanId, date));
}

function emiCategory(store: Store): string | null {
  const c = store.read.select({ id: categories.id, deleted: categories.deleted }).from(categories).where(eq(categories.id, EMI_CATEGORY_ID)).get();
  return c && !c.deleted ? c.id : null;
}

/** How a payment towards a loan splits: a month's interest on what is owed, the rest principal. */
export function splitLoanPayment(store: Store, loan: Account, amount: number, date: ISODate): { interest: number; principal: number } {
  const ratePct = (loan.rateBp ?? 0) / 100;
  const interest = Math.min(amount, monthInterest(owedOn(store, loan.id, date), ratePct));
  return { interest, principal: amount - interest };
}

export interface LoanPaymentInput {
  /** Id of the principal transfer; the interest expense gets `<id>-i`. */
  id?: string;
  loanId: string;
  fromAccountId: string;
  date: ISODate;
  amount: number;
  memberId?: string | null;
  source?: TxSource;
  recurringId?: string | null;
  note?: string | null;
}

/**
 * Records an EMI: the interest as an expense ("EMI & loans") and the principal as a transfer
 * into the loan, so what is owed falls by the principal only.
 */
export function recordLoanPayment(store: Store, p: LoanPaymentInput): { id: string; interest: number; principal: number } {
  if (!Number.isSafeInteger(p.amount) || p.amount <= 0) throw new Error('Enter an amount greater than zero.');
  if (!p.fromAccountId) throw new Error('Pick the account the EMI is paid from.');
  if (p.fromAccountId === p.loanId) throw new Error('Pick the account the EMI is paid from.');
  const loan = accountById(store, p.loanId);
  if (!loan) throw new Error('Loan not found.');
  const id = p.id ?? newId();
  const base = {
    date: p.date,
    accountId: p.fromAccountId,
    memberId: p.memberId ?? null,
    merchant: loan.name,
    isShared: true,
    source: p.source ?? 'manual',
    recurringId: p.recurringId ?? null,
    createdAt: new Date().toISOString(),
  } as const;
  return store.batch(() => {
    const { interest, principal } = splitLoanPayment(store, loan, p.amount, p.date);
    if (principal > 0) {
      store.insert('transactions', { ...base, id, kind: 'transfer', amount: principal, toAccountId: loan.id, categoryId: null, note: p.note ?? 'EMI: principal' });
    }
    if (interest > 0) {
      store.insert('transactions', {
        ...base,
        id: `${id}${INTEREST_SUFFIX}`,
        kind: 'expense',
        amount: interest,
        toAccountId: null,
        categoryId: emiCategory(store),
        note: 'EMI: interest',
      });
    }
    return { id, interest, principal };
  });
}

/** True when payments into this account should be split into interest and principal. */
export function splitsPayments(account: Account): boolean {
  return account.type === 'loan' && (account.rateBp ?? 0) > 0;
}

export interface LoanPayment {
  id: string;
  date: ISODate;
  principal: number;
  interest: number;
}

/** Payments into a loan, newest first, with the interest recorded alongside each. */
export function loanPayments(store: Store, loanId: string, limit = 24): LoanPayment[] {
  const rows = store.read
    .select({ id: transactions.id, date: transactions.date, amount: transactions.amount })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, 'transfer'), eq(transactions.toAccountId, loanId)))
    .orderBy(desc(transactions.date))
    .limit(limit)
    .all();
  const interest = interestFor(store, rows.map((r) => r.id));
  return rows.map((r) => ({ id: r.id, date: r.date, principal: r.amount, interest: interest.get(r.id) ?? 0 }));
}

function interestFor(store: Store, ids: string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const rows = store.read
    .select({ id: transactions.id, amount: transactions.amount })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), inArray(transactions.id, ids.map((i) => `${i}${INTEREST_SUFFIX}`))))
    .all();
  for (const r of rows) out.set(r.id.slice(0, -INTEREST_SUFFIX.length), r.amount);
  return out;
}

/** How close (in days) two EMIs into a loan must be to look like the same one entered twice. */
const DUPLICATE_WINDOW_DAYS = 20;

/**
 * An earlier payment into this loan that the one being recorded probably duplicates: for a loan, any
 * payment within ~20 days (an EMI is monthly, so a second one that close is usually the same EMI again,
 * e.g. posted by a recurring EMI and then recorded by hand); for a card, the same amount on the same day.
 * `amount` is the whole payment (principal and interest).
 */
export function findDuplicateLoanPayment(store: Store, loan: Account, date: ISODate, amount: number): LoanPayment | null {
  const card = loan.type === 'credit_card';
  const window = card ? 0 : DUPLICATE_WINDOW_DAYS;
  const rows = store.read
    .select({ id: transactions.id, date: transactions.date, amount: transactions.amount })
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        eq(transactions.kind, 'transfer'),
        eq(transactions.toAccountId, loan.id),
        gte(transactions.date, addDays(date, -window)),
        lte(transactions.date, addDays(date, window)),
      ),
    )
    .orderBy(desc(transactions.date))
    .all();
  const interest = interestFor(store, rows.map((r) => r.id));
  const payments = rows.map((r) => ({ id: r.id, date: r.date, principal: r.amount, interest: interest.get(r.id) ?? 0 }));
  const match = card ? payments.find((x) => x.principal + x.interest === amount) : (payments.find((x) => x.date === date) ?? payments[0]);
  return match ?? null;
}

/** 1 April of the financial year that contains `date`. */
export function financialYearStart(date: ISODate): ISODate {
  const [y, m] = date.split('-').map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/** Interest and principal paid on a loan in the current financial year (for 24(b), 80C, 80E). */
export function paidThisFinancialYear(store: Store, loanId: string, todayISO: ISODate): { from: ISODate; principal: number; interest: number } {
  const from = financialYearStart(todayISO);
  const to = `${Number(from.slice(0, 4)) + 1}-04-01`;
  const rows = store.read
    .select({ id: transactions.id, amount: transactions.amount })
    .from(transactions)
    .where(
      and(
        eq(transactions.deleted, false),
        eq(transactions.kind, 'transfer'),
        eq(transactions.toAccountId, loanId),
        gte(transactions.date, from),
        lt(transactions.date, to),
      ),
    )
    .all();
  const interest = interestFor(store, rows.map((r) => r.id));
  return {
    from,
    principal: rows.reduce((s, r) => s + r.amount, 0),
    interest: [...interest.values()].reduce((s, v) => s + v, 0),
  };
}

/** Date of the latest payment into the loan, if any. */
export function lastLoanPayment(store: Store, loanId: string): ISODate | null {
  return (
    store.read
      .select({ d: sql<string | null>`max(${transactions.date})` })
      .from(transactions)
      .where(and(eq(transactions.deleted, false), eq(transactions.kind, 'transfer'), eq(transactions.toAccountId, loanId)))
      .get()?.d ?? null
  );
}

/** Sets what is owed today (from the lender's statement) by shifting the starting balance. */
export function setOutstanding(store: Store, loanId: string, outstanding: number, todayISO: ISODate): void {
  if (!Number.isSafeInteger(outstanding) || outstanding < 0) throw new Error('Enter a valid amount.');
  const loan = accountById(store, loanId);
  if (!loan) throw new Error('Loan not found.');
  const diff = -outstanding - balanceOn(store, loanId, todayISO);
  if (diff) store.update('accounts', loanId, { openingBalance: loan.openingBalance + diff });
}
