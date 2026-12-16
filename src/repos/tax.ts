import { and, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { categories, policies, transactions, type Account, type Member, type Policy } from '@/db/schema';
import type { Store } from '@/db/store';
import { addDays, addMonths, daysBetween, type ISODate } from '@/domain/dates';
import { premiumDatesBetween } from '@/domain/insurance';
import { monthInterest } from '@/domain/loans';
import { upcoming } from '@/domain/recurring';
import { compareRegimes, type Regime, type TaxComparison, type TaxInput } from '@/domain/tax';
import { taxRulesFor, type AgeBand, type TaxRules } from '@/domain/tax-rules';

import { casFlowsFor } from './cas-links';
import { financialYearStart, lastLoanPayment, paidThisFinancialYear } from './debts';
import { listRecurring } from './recurring';
import { accountBalances } from './reports';
import { listMembers } from './setup';

/**
 * Tax helper: one profile per person per financial year (synced family settings `tax-<year>-<member>`),
 * plus what the app already knows: contributions to EPF, PPF, NPS and tax-saver investments, life and
 * health premiums, home and education loan EMIs, and rent paid, so far and still due by 31 March.
 */

export const TAX_PROFILE_PREFIX = 'tax-';
/** Family setting: the member who claims joint and family items (family floaters, rent with no payer...). */
export const TAX_PAYER_SETTING = 'taxFamilyPayer';

/** What the app can find in the records; each can be replaced by a typed amount. */
export type AutoKey = 'epf' | 'ppf' | 'taxSaver' | 'lifePremiums' | 'homePrincipal' | 'nps' | 'healthPremiums' | 'homeInterest' | 'educationInterest' | 'rent';

export interface TaxProfile {
  age: AgeBand;
  /** Gross salary for the year (from the payslip or Form 16), paise. */
  salary: number;
  /** Basic + DA for the year; null = not known. */
  basic: number | null;
  hra: number;
  metro: boolean;
  professionalTax: number;
  employerNps: number;
  otherIncome: number;
  savingsInterest: number;
  rentReceived: number;
  /** Children's tuition fees, NSC, Sukanya Samriddhi, stamp duty... (other 80C). */
  extra80C: number;
  parentsHealth: number;
  parentsSenior: boolean;
  checkup: number;
  otherDeductions: number;
  /** TDS and advance tax paid for the year. */
  taxPaid: number;
  /** The regime the employer deducts tax under, if known. */
  declared: Regime | null;
  /** Amounts typed in place of what the app found. */
  overrides: Partial<Record<AutoKey, number>>;
}

export const EMPTY_PROFILE: TaxProfile = {
  age: 'below60',
  salary: 0,
  basic: null,
  hra: 0,
  metro: false,
  professionalTax: 0,
  employerNps: 0,
  otherIncome: 0,
  savingsInterest: 0,
  rentReceived: 0,
  extra80C: 0,
  parentsHealth: 0,
  parentsSenior: false,
  checkup: 0,
  otherDeductions: 0,
  taxPaid: 0,
  declared: null,
  overrides: {},
};

export interface FinancialYear {
  startYear: number;
  label: string;
  /** 1 April. */
  from: ISODate;
  /** 1 April of the next year (exclusive). */
  to: ISODate;
  /** The year that contains today. */
  current: boolean;
  /** Days left to 31 March, for the current year. */
  daysLeft: number | null;
}

export function financialYear(todayISO: ISODate, startYear?: number): FinancialYear {
  const thisStart = Number(financialYearStart(todayISO).slice(0, 4));
  const y = startYear ?? thisStart;
  const from = `${y}-04-01`;
  const to = `${y + 1}-04-01`;
  const current = y === thisStart;
  return { startYear: y, label: taxRulesFor(y).rules.label, from, to, current, daysLeft: current ? daysBetween(todayISO, to) : null };
}

const profileKey = (startYear: number, memberId: string) => `${TAX_PROFILE_PREFIX}${startYear}-${memberId}`;

/** The saved profile for the year, or last year's as a starting point. */
export function getTaxProfile(store: Store, memberId: string, startYear: number): { profile: TaxProfile; from: 'this' | 'last' } | null {
  const mine = store.getFamilySetting<Partial<TaxProfile> | null>(profileKey(startYear, memberId), null);
  if (mine) return { profile: { ...EMPTY_PROFILE, ...mine, overrides: { ...mine.overrides } }, from: 'this' };
  const last = store.getFamilySetting<Partial<TaxProfile> | null>(profileKey(startYear - 1, memberId), null);
  // Amounts typed for last year's records don't carry over; the year's own records do.
  if (last) return { profile: { ...EMPTY_PROFILE, ...last, taxPaid: 0, declared: null, overrides: {} }, from: 'last' };
  return null;
}

export function saveTaxProfile(store: Store, memberId: string, startYear: number, profile: TaxProfile): void {
  const amounts = [
    profile.salary,
    profile.basic ?? 0,
    profile.hra,
    profile.professionalTax,
    profile.employerNps,
    profile.otherIncome,
    profile.savingsInterest,
    profile.rentReceived,
    profile.extra80C,
    profile.parentsHealth,
    profile.checkup,
    profile.otherDeductions,
    profile.taxPaid,
    ...Object.values(profile.overrides),
  ];
  if (amounts.some((v) => v === undefined || !Number.isSafeInteger(v) || v < 0)) throw new Error('Enter valid amounts.');
  if (profile.basic !== null && profile.salary > 0 && profile.basic > profile.salary) throw new Error('Basic pay can’t be more than the gross salary.');
  if (profile.hra > profile.salary && profile.salary > 0) throw new Error('HRA can’t be more than the gross salary.');
  if (profile.savingsInterest > profile.otherIncome) throw new Error('Bank interest is part of other income: raise other income first.');
  store.setFamilySetting(profileKey(startYear, memberId), profile);
}

export function deleteTaxProfile(store: Store, memberId: string, startYear: number): void {
  store.setFamilySetting(profileKey(startYear, memberId), null);
}

export function taxPayer(store: Store, members: Member[] = listMembers(store)): string | null {
  const id = store.getFamilySetting<string | null>(TAX_PAYER_SETTING, null);
  return members.some((m) => m.id === id) ? id : (members[0]?.id ?? null);
}

export function setTaxPayer(store: Store, memberId: string): void {
  store.setFamilySetting(TAX_PAYER_SETTING, memberId);
}

// -- what the records show -------------------------------------------------------------

export interface AutoItem {
  key: AutoKey;
  label: string;
  section: string;
  /** Paid in the year up to today. */
  paid: number;
  /** Still due by 31 March (recurring items, premiums, EMIs). */
  due: number;
  /** Where it came from: account and policy names. */
  sources: string[];
  /** The amount typed instead, if any. */
  override: number | null;
  /** What is used: the override, or paid + due. */
  value: number;
}

const AUTO_INFO: Record<AutoKey, { label: string; section: string }> = {
  epf: { label: 'EPF / VPF (your share)', section: '80C' },
  ppf: { label: 'PPF', section: '80C' },
  taxSaver: { label: 'ELSS, tax-saver FD, NSC, SSY', section: '80C' },
  lifePremiums: { label: 'Life insurance premiums', section: '80C' },
  homePrincipal: { label: 'Home loan principal', section: '80C' },
  nps: { label: 'NPS (your own)', section: '80CCD(1B)' },
  healthPremiums: { label: 'Health insurance premiums', section: '80D' },
  homeInterest: { label: 'Home loan interest', section: '24(b)' },
  educationInterest: { label: 'Education loan interest', section: '80E' },
  rent: { label: 'Rent paid', section: 'HRA' },
};

export const AUTO_KEYS = Object.keys(AUTO_INFO) as AutoKey[];

export function autoInfo(key: AutoKey) {
  return AUTO_INFO[key];
}

interface Scope {
  memberId: string;
  /** This member claims joint / unassigned items. */
  isPayer: boolean;
  memberCount: number;
  fy: FinancialYear;
  today: ISODate;
}

/** The share of an item that belongs to this member: their own, or joint items for the payer; joint loans are split. */
function share(ownerId: string | null, s: Scope, splitJoint = false): number {
  if (ownerId === s.memberId) return 1;
  if (ownerId !== null) return 0;
  if (splitJoint) return 1 / Math.max(1, s.memberCount);
  return s.isPayer ? 1 : 0;
}

/** The last day of the year, inclusive. */
const lastDay = (fy: FinancialYear) => addDays(fy.to, -1);

/** Money put into an investment account in the year, and recurring transfers still due. */
function contributions(store: Store, a: Account, s: Scope): { paid: number; due: number } {
  const paid =
    store.read
      .select({ t: sql<number>`coalesce(sum(${transactions.amount}), 0)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.deleted, false),
          eq(transactions.kind, 'transfer'),
          eq(transactions.toAccountId, a.id),
          ne(transactions.accountId, a.id),
          gte(transactions.date, s.fy.from),
          lt(transactions.date, s.fy.to),
        ),
      )
      .get()?.t ?? 0;
  // A fund imported from a CAS: its purchases in the year. Otherwise the opening amount was invested on the start date.
  const fromCas = casFlowsFor(store, a.id);
  const opening = fromCas
    ? fromCas.filter((f) => f.amount < 0 && f.date >= s.fy.from && f.date < s.fy.to).reduce((t, f) => t - f.amount, 0)
    : a.startDate && a.startDate >= s.fy.from && a.startDate < s.fy.to
      ? Math.max(0, a.openingBalance)
      : 0;
  return { paid: paid + opening, due: s.fy.current ? dueByRules(store, s, (r) => r.kind === 'transfer' && r.toAccountId === a.id) : 0 };
}

/** Recurring items still due between tomorrow and 31 March. */
function dueByRules(store: Store, s: Scope, match: (r: ReturnType<typeof listRecurring>[number]) => boolean, perItem?: (amount: number) => number): number {
  let total = 0;
  for (const r of listRecurring(store)) {
    if (!r.active || !match(r)) continue;
    const dates = upcoming(r, addDays(s.today, 1), lastDay(s.fy), 400);
    total += dates.length * (perItem ? perItem(r.amount) : r.amount);
  }
  return total;
}

function categoryIds(store: Store, key: string): string[] {
  const id = `cat-${key}`;
  return store.read
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.deleted, false), or(eq(categories.id, id), eq(categories.parentId, id))))
    .all()
    .map((c) => c.id);
}

/** Total of a category (and its subcategories) for this member in the year; unassigned rows go to the payer. */
function categoryTotal(store: Store, s: Scope, key: string, kind: 'expense' | 'income'): number {
  const ids = categoryIds(store, key);
  if (!ids.length) return 0;
  const who = s.isPayer ? or(eq(transactions.memberId, s.memberId), isNull(transactions.memberId)) : eq(transactions.memberId, s.memberId);
  return (
    store.read
      .select({ t: sql<number>`coalesce(sum(${transactions.amount}), 0)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.deleted, false),
          eq(transactions.kind, kind),
          inArray(transactions.categoryId, ids),
          gte(transactions.date, s.fy.from),
          lt(transactions.date, s.fy.to),
          who,
        ),
      )
      .get()?.t ?? 0
  );
}

/** Premiums of this member's policies in the year (employer-paid group cover excluded). */
function premiums(list: Policy[], s: Scope, kinds: Policy['kind'][]): { paid: number; due: number; sources: string[] } {
  let paid = 0;
  let due = 0;
  const sources: string[] = [];
  for (const p of list) {
    if (!kinds.includes(p.kind) || p.employer || !p.premium || share(p.memberId, s) === 0) continue;
    const dates = premiumDatesBetween(p, s.fy.from, s.fy.to);
    if (!dates.length) continue;
    for (const d of dates) {
      if (d <= s.today) paid += p.premium;
      else due += p.premium;
    }
    sources.push(p.name);
  }
  return { paid, due, sources };
}

/** Interest and principal paid on a loan in the year, and an estimate of the EMIs still due. */
function loanYear(store: Store, a: Account, s: Scope): { principal: number; interest: number; duePrincipal: number; dueInterest: number } {
  const paid = paidThisFinancialYear(store, a.id, s.fy.from);
  let duePrincipal = 0;
  let dueInterest = 0;
  if (s.fy.current && a.rateBp) {
    let owed = Math.max(0, -(accountBalances(store).find((b) => b.account.id === a.id)?.balance ?? 0));
    const dates: { amount: number }[] = [];
    for (const r of listRecurring(store)) {
      if (!r.active || r.kind !== 'transfer' || r.toAccountId !== a.id) continue;
      const n = upcoming(r, addDays(s.today, 1), lastDay(s.fy), 24).length;
      for (let k = 0; k < n; k++) dates.push({ amount: r.amount });
    }
    // No recurring EMI: assume the EMI continues monthly if one was paid in the last 45 days.
    if (!dates.length && a.emi) {
      const last = lastLoanPayment(store, a.id);
      if (last && last >= addDays(s.today, -45)) {
        for (let d = addMonths(last, 1); d < s.fy.to; d = addMonths(d, 1)) if (d > s.today) dates.push({ amount: a.emi });
      }
    }
    for (const { amount } of dates) {
      if (owed <= 0) break;
      const interest = Math.min(amount, monthInterest(owed, a.rateBp / 100));
      const principal = Math.min(owed, amount - interest);
      dueInterest += interest;
      duePrincipal += principal;
      owed -= principal;
    }
  }
  return { principal: paid.principal, interest: paid.interest, duePrincipal, dueInterest };
}

/** Everything the records say for one member in the year. */
export function autoItems(store: Store, memberId: string, fy: FinancialYear, todayISO: ISODate, overrides: TaxProfile['overrides'] = {}): AutoItem[] {
  const members = listMembers(store);
  const s: Scope = { memberId, isPayer: taxPayer(store, members) === memberId, memberCount: members.length, fy, today: todayISO };
  const acc = new Map<AutoKey, { paid: number; due: number; sources: string[] }>(AUTO_KEYS.map((k) => [k, { paid: 0, due: 0, sources: [] }]));
  const add = (key: AutoKey, paid: number, due: number, source: string) => {
    if (paid <= 0 && due <= 0) return;
    const x = acc.get(key)!;
    x.paid += Math.round(paid);
    x.due += Math.round(due);
    if (!x.sources.includes(source)) x.sources.push(source);
  };

  for (const { account: a } of accountBalances(store)) {
    if (a.type === 'investment') {
      const key: AutoKey | null = a.investKind === 'epf' ? 'epf' : a.investKind === 'ppf' ? 'ppf' : a.investKind === 'nps' ? 'nps' : a.taxSaver ? 'taxSaver' : null;
      if (!key || share(a.ownerId, s) === 0) continue;
      const c = contributions(store, a, s);
      add(key, c.paid, c.due, a.name);
    } else if (a.type === 'loan' && (a.loanKind === 'home' || a.loanKind === 'education')) {
      const k = share(a.ownerId, s, true);
      if (k === 0) continue;
      const y = loanYear(store, a, s);
      const label = k < 1 ? `${a.name} (your share)` : a.name;
      if (a.loanKind === 'home') {
        add('homePrincipal', y.principal * k, y.duePrincipal * k, label);
        add('homeInterest', y.interest * k, y.dueInterest * k, label);
      } else add('educationInterest', y.interest * k, y.dueInterest * k, label);
    }
  }

  const pols = store.read.select().from(policies).where(eq(policies.deleted, false)).all();
  const premiumKinds: [AutoKey, Policy['kind'][]][] = [
    ['lifePremiums', ['term', 'life']],
    ['healthPremiums', ['health']],
  ];
  for (const [key, kinds] of premiumKinds) {
    const p = premiums(pols, s, kinds);
    const x = acc.get(key)!;
    x.paid += p.paid;
    x.due += p.due;
    x.sources.push(...p.sources);
  }

  const rentIds = new Set(categoryIds(store, 'rent'));
  const rentPaid = categoryTotal(store, s, 'rent', 'expense');
  const rentDue = fy.current
    ? dueByRules(store, s, (r) => r.kind === 'expense' && !!r.categoryId && rentIds.has(r.categoryId) && (r.memberId === memberId || (r.memberId === null && s.isPayer)))
    : 0;
  add('rent', rentPaid, rentDue, 'Rent');

  return AUTO_KEYS.map((key) => {
    const x = acc.get(key)!;
    const override = overrides[key] ?? null;
    return { key, ...AUTO_INFO[key], paid: x.paid, due: x.due, sources: x.sources, override, value: override ?? x.paid + x.due };
  });
}

export interface TaxHints {
  /** Salary credited (take-home) in the year so far, and over how many months. */
  takeHome: number;
  takeHomeMonths: number;
  /** Take-home pay for a whole year at that pace. */
  takeHomeYear: number;
  interest: number;
  dividends: number;
  rentReceived: number;
  /** "Taxes" spending recorded in the year (advance tax, self-assessment...). */
  taxesRecorded: number;
}

export function taxHints(store: Store, memberId: string, fy: FinancialYear, todayISO: ISODate): TaxHints {
  const members = listMembers(store);
  const s: Scope = { memberId, isPayer: false, memberCount: members.length, fy, today: todayISO };
  const takeHome = categoryTotal(store, s, 'salary', 'income');
  const ids = categoryIds(store, 'salary');
  const months = ids.length
    ? store.read
        .select({ n: sql<number>`count(distinct substr(${transactions.date}, 1, 7))` })
        .from(transactions)
        .where(
          and(
            eq(transactions.deleted, false),
            eq(transactions.kind, 'income'),
            inArray(transactions.categoryId, ids),
            eq(transactions.memberId, memberId),
            gte(transactions.date, fy.from),
            lt(transactions.date, fy.to),
          ),
        )
        .get()?.n ?? 0
    : 0;
  return {
    takeHome,
    takeHomeMonths: months,
    takeHomeYear: months ? Math.round((takeHome / months) * 12) : 0,
    interest: categoryTotal(store, s, 'interest', 'income'),
    dividends: categoryTotal(store, s, 'dividends', 'income'),
    rentReceived: categoryTotal(store, s, 'rent-in', 'income'),
    taxesRecorded: categoryTotal(store, s, 'taxes', 'expense'),
  };
}

// -- the report ------------------------------------------------------------------------

export function taxInput(profile: TaxProfile, auto: AutoItem[]): TaxInput {
  const v = (k: AutoKey) => auto.find((a) => a.key === k)?.value ?? 0;
  return {
    age: profile.age,
    salary: profile.salary,
    basic: profile.basic,
    hraReceived: profile.hra,
    rentPaid: v('rent'),
    metro: profile.metro,
    professionalTax: profile.professionalTax,
    employerNps: profile.employerNps,
    otherIncome: profile.otherIncome,
    savingsInterest: profile.savingsInterest,
    rentReceived: profile.rentReceived,
    c80: v('epf') + v('ppf') + v('taxSaver') + v('lifePremiums') + v('homePrincipal') + profile.extra80C,
    npsOwn: v('nps'),
    healthSelf: v('healthPremiums'),
    healthParents: profile.parentsHealth,
    parentsSenior: profile.parentsSenior,
    checkup: profile.checkup,
    homeLoanInterest: v('homeInterest'),
    educationLoanInterest: v('educationInterest'),
    otherDeductions: profile.otherDeductions,
  };
}

export interface TaxReport {
  member: Member;
  fy: FinancialYear;
  rules: TaxRules;
  /** The year has no rules of its own yet; the latest are used. */
  outOfDate: boolean;
  profile: TaxProfile | null;
  /** 'last' = carried over from last year and not yet saved for this one. */
  profileFrom: 'this' | 'last' | null;
  auto: AutoItem[];
  hints: TaxHints;
  comparison: TaxComparison | null;
  /** Tax still to pay (negative = refund) under the regime the employer uses, or the better one. */
  balance: number | null;
}

export function taxReport(store: Store, memberId: string, todayISO: ISODate, startYear?: number): TaxReport | null {
  const member = listMembers(store).find((m) => m.id === memberId);
  if (!member) return null;
  const fy = financialYear(todayISO, startYear);
  const { rules, outOfDate } = taxRulesFor(fy.startYear);
  const saved = getTaxProfile(store, memberId, fy.startYear);
  const profile = saved?.profile ?? null;
  const auto = autoItems(store, memberId, fy, todayISO, profile?.overrides);
  const hasIncome = !!profile && profile.salary + profile.otherIncome + profile.rentReceived > 0;
  const comparison = hasIncome ? compareRegimes(rules, taxInput(profile!, auto)) : null;
  const regime = profile?.declared ?? comparison?.better;
  return {
    member,
    fy,
    rules,
    outOfDate,
    profile,
    profileFrom: saved?.from ?? null,
    auto,
    hints: taxHints(store, memberId, fy, todayISO),
    comparison,
    balance: comparison && regime && profile!.taxPaid > 0 ? comparison[regime].total - profile!.taxPaid : null,
  };
}

export function familyTax(store: Store, todayISO: ISODate, startYear?: number): TaxReport[] {
  return listMembers(store)
    .map((m) => taxReport(store, m.id, todayISO, startYear))
    .filter((r): r is TaxReport => r !== null);
}

/** Dec–Mar: tax-saving season (proofs to the employer, investing before 31 March). */
export function isTaxSeason(todayISO: ISODate): boolean {
  const m = Number(todayISO.slice(5, 7));
  return m === 12 || m <= 3;
}

export interface TaxNudge {
  memberId: string;
  name: string;
  kind: 'invest' | 'switch' | 'setup';
  /** Amount to invest (invest), or the saving. */
  amount: number;
  saves: number;
  daysLeft: number;
}

/**
 * The one thing worth saying on Home in tax season: investing the unused room that saves the most under
 * the old regime (when that regime is, or then becomes, the cheaper one), a regime that costs more than
 * the other, or setting the helper up.
 */
export function taxNudge(store: Store, todayISO: ISODate): TaxNudge | null {
  if (!isTaxSeason(todayISO)) return null;
  const reports = familyTax(store, todayISO);
  let best: TaxNudge | null = null;
  for (const r of reports) {
    const c = r.comparison;
    if (!c || r.profileFrom !== 'this') continue;
    const daysLeft = r.fy.daysLeft ?? 0;
    // Investing is only worth it if the old regime ends up cheaper than the new one.
    const top = c.room[0];
    if (top && top.saves > 0) {
      const after = c.old.total - top.saves;
      const gain = Math.min(top.saves, c.new.total - after);
      if (gain > 0 && (!best || gain > best.saves)) best = { memberId: r.member.id, name: r.member.name, kind: 'invest', amount: top.room, saves: gain, daysLeft };
    }
    const declared = r.profile?.declared;
    if (declared && declared !== c.better && c.saving > 0 && (!best || c.saving > best.saves)) {
      best = { memberId: r.member.id, name: r.member.name, kind: 'switch', amount: c.saving, saves: c.saving, daysLeft };
    }
  }
  if (best) return best;
  if (reports.length && reports.every((r) => r.profileFrom !== 'this')) {
    const m = reports[0];
    return { memberId: m.member.id, name: m.member.name, kind: 'setup', amount: 0, saves: 0, daysLeft: m.fy.daysLeft ?? 0 };
  }
  return null;
}
