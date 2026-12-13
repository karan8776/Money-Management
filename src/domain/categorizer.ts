/**
 * On-device categorization, learned from the family's own transactions.
 *
 * A category is suggested in this order:
 *   1. a **rule** for this exact payee (made from your corrections, or by hand);
 *   2. a **keyword rule** ("anything containing 'petrol pump'");
 *   3. **history**: the category you used for this payee before, recent choices counting most;
 *   4. **similar payees**: a small naive Bayes classifier over the words of payee names
 *      ("Swiggy BLR" ≈ "Swiggy", "Apollo Pharmacy Indiranagar" ≈ "Apollo Pharmacy");
 *   5. common Indian merchants (`import/categorize.ts`), applied by the caller.
 *
 * Everything here is pure and runs on the phone; nothing is sent anywhere.
 */

import type { ISODate } from './dates';

export type CatKind = 'expense' | 'income';
export type SuggestionSource = 'rule' | 'keyword' | 'history' | 'similar' | 'common';

export interface CategorySuggestion {
  categoryId: string;
  source: SuggestionSource;
  /** 0–1: how strongly the evidence points to this category. */
  confidence: number;
  /** Strong enough to add a transaction without a review (bank SMS auto-capture). */
  sure: boolean;
}

export type RuleType = 'merchant' | 'keyword';

export interface CategoryRule {
  id: string;
  type: RuleType;
  /** Normalized: a merchant key (`merchantKey`) or keyword text (`normalizeText`). */
  match: string;
  kind: CatKind;
  categoryId: string;
  /** The payee or keyword as typed, for display. */
  label: string;
  /** Made automatically from a correction (vs. added by hand). */
  learned: boolean;
  /** Kept on this phone only (made from a private account's transaction). */
  private: boolean;
  updatedAt: string;
}

/** One categorized transaction to learn from. */
export interface Example {
  merchant: string;
  categoryId: string;
  date: ISODate;
}

// -- text normalization -----------------------------------------------------------

/** Words that say nothing about what was bought: company suffixes, payment words, UPI handles, city codes. */
const NOISE = new Set(
  (
    'pvt private ltd limited llp inc corp corporation co company com www the and of for to by from via at ' +
    'india ind in pay payment payments paid upi pos ecom online txn ref transfer neft imps rtgs cr dr p2m p2a mmt ' +
    'ybl ibl axl apl okaxis oksbi okicici okhdfcbank paytmqr ' +
    'services service solutions technologies technology tech enterprises enterprise traders trading retail ventures ' +
    'international intl store stores shop shops outlet mr mrs ms shri sri smt ' +
    'blr bangalore bengaluru mumbai mum bom delhi del ndl hyderabad hyd chennai chn che pune kolkata kol ccu ' +
    'gurgaon gurugram ggn noida thane ahmedabad amd jaipur lucknow kochi'
  ).split(' '),
);

/** Lowercase letters and digits only, words separated by single spaces. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The meaningful words of a payee name: "SWIGGY8@YBL BLR" → ["swiggy"], "Apollo Pharmacy Pvt Ltd" → ["apollo", "pharmacy"]. */
export function merchantTokens(name: string): string[] {
  const words = name
    .toLowerCase()
    .replace(/@[a-z]+/g, ' ') // UPI handle suffix
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .map((w) => w.replace(/^\d+|\d+$/g, ''))
    .filter((w) => w.length >= 2 && !/\d/.test(w));
  const out: string[] = [];
  for (const w of words) if (!NOISE.has(w) && !out.includes(w)) out.push(w);
  return out;
}

/** A stable key for a payee: its meaningful words. Empty when it has none. */
export function merchantKey(name: string): string {
  return merchantTokens(name).join(' ');
}

/** Whether a rule applies to a payee (and, for keyword rules, the rest of the text such as an SMS or narration). */
export function ruleMatches(rule: Pick<CategoryRule, 'type' | 'match'>, merchant: string, text = ''): boolean {
  if (!rule.match) return false;
  if (rule.type === 'merchant') return merchantKey(merchant) === rule.match;
  const hay = ` ${normalizeText(`${merchant} ${text}`)}`;
  return hay.includes(` ${rule.match}`);
}

// -- history -------------------------------------------------------------------------

/** Each older choice for the same payee counts this much less than the one after it. */
const RECENCY = 0.6;
/** Share of the (recency-weighted) votes the top category needs before it is "sure". */
const HISTORY_SURE = 0.7;

// -- similar payees (naive Bayes) -----------------------------------------------------

/** Pseudo-count pulling a word's category distribution towards the overall one. */
const SMOOTHING = 1;
const SIMILAR_MIN = 0.5;
const SIMILAR_SURE = 0.85;
/** Payees (weighted) behind the winning words before a similar-payee guess can be "sure". */
const SIMILAR_SURE_SUPPORT = 3;
/** Distinct payees needed before similar-payee guesses are made at all. */
const MIN_PAYEES = 5;

interface Vote {
  categoryId: string;
  date: ISODate;
  order: number;
}

/**
 * What the family's own history says, for one kind (expense or income). Build once per data
 * change, then ask it about as many payees as needed.
 */
export class CategoryModel {
  private byKey = new Map<string, Vote[]>();
  /** word → category → weight */
  private wordCats = new Map<string, Map<string, number>>();
  private wordTotal = new Map<string, number>();
  private prior = new Map<string, number>();
  private payees = 0;

  constructor(examples: Example[], validCategories?: Set<string>) {
    examples.forEach((e, order) => {
      if (validCategories && !validCategories.has(e.categoryId)) return;
      const key = merchantKey(e.merchant);
      if (!key) return;
      const list = this.byKey.get(key) ?? [];
      list.push({ categoryId: e.categoryId, date: e.date, order });
      this.byKey.set(key, list);
    });

    // Train on (payee, category) pairs, so a tea stall visited 300 times doesn't drown out everything else:
    // a pair counts 1, rising to at most 2 for a payee used ten times or more.
    const priorRaw = new Map<string, number>();
    for (const [key, votes] of this.byKey) {
      const counts = new Map<string, number>();
      for (const v of votes) counts.set(v.categoryId, (counts.get(v.categoryId) ?? 0) + 1);
      this.payees += 1;
      for (const [cat, n] of counts) {
        const w = 1 + Math.min(1, Math.log10(n));
        priorRaw.set(cat, (priorRaw.get(cat) ?? 0) + w);
        for (const word of key.split(' ')) {
          const m = this.wordCats.get(word) ?? new Map<string, number>();
          m.set(cat, (m.get(cat) ?? 0) + w);
          this.wordCats.set(word, m);
          this.wordTotal.set(word, (this.wordTotal.get(word) ?? 0) + w);
        }
      }
    }
    const total = [...priorRaw.values()].reduce((a, b) => a + b, 0);
    for (const [cat, w] of priorRaw) this.prior.set(cat, (w + 1) / (total + priorRaw.size));
  }

  /** The category used for this exact payee before, recent choices weighing most. */
  history(merchant: string): CategorySuggestion | null {
    const key = merchantKey(merchant);
    const votes = key ? this.byKey.get(key) : undefined;
    if (!votes?.length) return null;
    const newestFirst = [...votes].sort((a, b) => (a.date === b.date ? b.order - a.order : a.date < b.date ? 1 : -1));
    const scores = new Map<string, number>();
    let total = 0;
    newestFirst.slice(0, 20).forEach((v, rank) => {
      const w = RECENCY ** rank;
      scores.set(v.categoryId, (scores.get(v.categoryId) ?? 0) + w);
      total += w;
    });
    const [categoryId, score] = [...scores].sort((a, b) => b[1] - a[1])[0];
    const confidence = score / total;
    return { categoryId, source: 'history', confidence, sure: confidence >= HISTORY_SURE };
  }

  /** A guess from payees with words in common (naive Bayes over the words of payee names). */
  similar(merchant: string): CategorySuggestion | null {
    if (this.payees < MIN_PAYEES) return null;
    const words = merchantTokens(merchant).filter((w) => this.wordTotal.has(w));
    if (!words.length) return null;

    // P(c | words) ∝ P(c) · Π P(c | word) / P(c), each P(c | word) smoothed towards P(c).
    const logScores = new Map<string, number>();
    for (const [cat, p] of this.prior) {
      let s = Math.log(p);
      for (const w of words) {
        const n = this.wordCats.get(w)!.get(cat) ?? 0;
        const pw = (n + SMOOTHING * p) / (this.wordTotal.get(w)! + SMOOTHING);
        s += Math.log(pw / p);
      }
      logScores.set(cat, s);
    }
    const maxLog = Math.max(...logScores.values());
    let sum = 0;
    for (const s of logScores.values()) sum += Math.exp(s - maxLog);
    const [categoryId, best] = [...logScores].sort((a, b) => b[1] - a[1])[0];
    const confidence = Math.exp(best - maxLog) / sum;
    if (confidence < SIMILAR_MIN) return null;
    const support = Math.max(...words.map((w) => this.wordCats.get(w)!.get(categoryId) ?? 0));
    return { categoryId, source: 'similar', confidence, sure: confidence >= SIMILAR_SURE && support >= SIMILAR_SURE_SUPPORT };
  }
}

/** Rules first (exact payee, then the longest matching keyword), then history, then similar payees. */
export function suggestFromModel(
  model: CategoryModel,
  rules: CategoryRule[],
  merchant: string,
  text = '',
  validCategories?: Set<string>,
): CategorySuggestion | null {
  const ok = (id: string) => !validCategories || validCategories.has(id);
  const key = merchantKey(merchant);
  if (key) {
    const exact = rules.find((r) => r.type === 'merchant' && r.match === key && ok(r.categoryId));
    if (exact) return { categoryId: exact.categoryId, source: 'rule', confidence: 1, sure: true };
  }
  const keyword = rules
    .filter((r) => r.type === 'keyword' && ok(r.categoryId) && ruleMatches(r, merchant, text))
    .sort((a, b) => b.match.length - a.match.length)[0];
  if (keyword) return { categoryId: keyword.categoryId, source: 'keyword', confidence: 1, sure: true };
  return model.history(merchant) ?? model.similar(merchant);
}
