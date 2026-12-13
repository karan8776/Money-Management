import { sha256 } from '@noble/hashes/sha2.js';
import { and, eq, inArray, isNotNull, isNull, like, ne } from 'drizzle-orm';

import { accounts, deviceKv, familySettings, transactions, type Transaction } from '@/db/schema';
import type { Store } from '@/db/store';
import {
  CategoryModel,
  merchantKey,
  normalizeText,
  ruleMatches,
  suggestFromModel,
  type CategoryRule,
  type CategorySuggestion,
  type CatKind,
  type RuleType,
} from '@/domain/categorizer';
import { categoryKeyFor } from '@/import/categorize';
import { toHex, utf8Encode } from '@/lib/bytes';

import { listCategories } from './setup';

/**
 * Smarter categorization: rules (learned from corrections, or added by hand) plus a model of the
 * family's own history, rebuilt only when data changes. Rules are family settings `catRule:<hash>`
 * (one row per rule, so the two phones can add different rules without overwriting each other);
 * a rule learned from a private account's transaction is kept in `device_kv` under the same key
 * instead, so the payee never leaves this phone.
 */

const RULE_PREFIX = 'catRule:';
const hash = (s: string) => toHex(sha256(utf8Encode(s))).slice(0, 16);
const ruleId = (kind: CatKind, type: RuleType, match: string) => `${RULE_PREFIX}${hash(`${kind}|${type}|${match}`)}`;

// -- rules ------------------------------------------------------------------------------

function parseRule(id: string, value: string, isPrivate: boolean): CategoryRule[] {
  try {
    const r = JSON.parse(value) as Omit<CategoryRule, 'id' | 'private'>;
    if (!r || typeof r.match !== 'string' || typeof r.categoryId !== 'string') return [];
    return [{ ...r, id, private: isPrivate }];
  } catch {
    return [];
  }
}

/** Every rule: the family's, and this phone's own (private) ones, which win on a clash. */
export function listRules(store: Store): CategoryRule[] {
  const shared = store.read
    .select()
    .from(familySettings)
    .where(and(like(familySettings.id, `${RULE_PREFIX}%`), eq(familySettings.deleted, false)))
    .all()
    .flatMap((r) => parseRule(r.id, r.value, false));
  const own = store.read
    .select()
    .from(deviceKv)
    .where(like(deviceKv.key, `${RULE_PREFIX}%`))
    .all()
    .flatMap((r) => parseRule(r.key, r.value, true));
  const ownIds = new Set(own.map((r) => r.id));
  return [...own, ...shared.filter((r) => !ownIds.has(r.id))].sort((a, b) => a.label.localeCompare(b.label));
}

export interface RuleInput {
  type: RuleType;
  /** A payee name (merchant rules) or the words to look for (keyword rules). */
  text: string;
  kind: CatKind;
  categoryId: string;
  learned?: boolean;
  /** Keep it on this phone only. */
  private?: boolean;
}

/** Adds or replaces the rule for this payee / keyword. Returns its id, or null when the text has no usable words. */
export function saveRule(store: Store, input: RuleInput): string | null {
  const match = input.type === 'merchant' ? merchantKey(input.text) : normalizeText(input.text);
  if (match.length < 2) return null;
  const id = ruleId(input.kind, input.type, match);
  const value = {
    type: input.type,
    match,
    kind: input.kind,
    categoryId: input.categoryId,
    label: input.text.trim().replace(/\s+/g, ' ').slice(0, 60),
    learned: !!input.learned,
    updatedAt: new Date().toISOString(),
  };
  if (input.private) {
    store.setDevice(id, JSON.stringify(value));
  } else {
    store.batch(() => {
      if (store.getDevice(id) !== null) store.setDevice(id, null);
      store.setFamilySetting(id, value);
    });
  }
  return id;
}

export function deleteRule(store: Store, id: string): void {
  if (!id.startsWith(RULE_PREFIX)) return;
  store.batch(() => {
    if (store.getDevice(id) !== null) store.setDevice(id, null);
    if (store.getFamilySetting<unknown>(id, null) !== null) store.remove('family_settings', id);
  });
}

// -- suggestions -------------------------------------------------------------------------

interface Categorizer {
  version: number;
  suggest(merchant: string, text: string, kind: CatKind): CategorySuggestion | null;
}

const cache = new WeakMap<Store, Categorizer>();

/** The categorizer for the data as it is now (rebuilt after any change). */
export function categorizer(store: Store): Categorizer {
  const hit = cache.get(store);
  if (hit && hit.version === store.version) return hit;

  const cats = listCategories(store);
  const valid: Record<CatKind, Set<string>> = {
    expense: new Set(cats.filter((c) => c.kind === 'expense').map((c) => c.id)),
    income: new Set(cats.filter((c) => c.kind === 'income').map((c) => c.id)),
  };
  const rows = store.read
    .select({ merchant: transactions.merchant, categoryId: transactions.categoryId, kind: transactions.kind, date: transactions.date })
    .from(transactions)
    .where(and(eq(transactions.deleted, false), isNotNull(transactions.merchant), isNotNull(transactions.categoryId), ne(transactions.kind, 'transfer')))
    .orderBy(transactions.date, transactions.createdAt)
    .all();
  const examples = (kind: CatKind) =>
    rows.filter((r) => r.kind === kind).map((r) => ({ merchant: r.merchant!, categoryId: r.categoryId!, date: r.date }));
  const models: Record<CatKind, CategoryModel> = {
    expense: new CategoryModel(examples('expense'), valid.expense),
    income: new CategoryModel(examples('income'), valid.income),
  };
  const rules = listRules(store);

  const built: Categorizer = {
    version: store.version,
    suggest(merchant, text, kind) {
      const own = suggestFromModel(
        models[kind],
        rules.filter((r) => r.kind === kind),
        merchant,
        text,
        valid[kind],
      );
      if (own && (own.source !== 'similar' || own.sure)) return own;
      // Common Indian merchants come before a weak guess from similar payees.
      const key = categoryKeyFor(`${merchant} ${text}`, kind);
      if (key && valid[kind].has(`cat-${key}`)) return { categoryId: `cat-${key}`, source: 'common', confidence: 0.9, sure: true };
      return own;
    },
  };
  cache.set(store, built);
  return built;
}

/** The best category for a payee (and any other text, such as an SMS or narration), with where it came from. */
export function suggestCategoryDetail(store: Store, merchant: string, kind: CatKind, text = ''): CategorySuggestion | null {
  if (!merchant.trim() && !text.trim()) return null;
  return categorizer(store).suggest(merchant, text, kind);
}

// -- learning from corrections ----------------------------------------------------------

export interface Correction {
  merchant: string;
  kind: CatKind;
  /** What the user chose. */
  categoryId: string | null;
  /** What the app had suggested. */
  suggestedCategoryId: string | null;
  accountId: string;
}

/**
 * Turns review-screen corrections into payee rules: when a suggested category was changed to another,
 * that payee gets the new category from then on. Choices made where nothing was suggested need no rule
 * (history picks them up). Returns how many rules were made.
 */
export function learnFromCorrections(store: Store, corrections: Correction[]): number {
  const latest = new Map<string, Correction & { key: string }>();
  for (const c of corrections) {
    if (!c.categoryId || !c.suggestedCategoryId || c.categoryId === c.suggestedCategoryId) continue;
    const key = merchantKey(c.merchant);
    if (key) latest.set(`${c.kind}|${key}`, { ...c, key });
  }
  if (!latest.size) return 0;
  const privateAccounts = new Set(
    store.read.select({ id: accounts.id }).from(accounts).where(eq(accounts.isPrivate, true)).all().map((a) => a.id),
  );
  store.batch(() => {
    for (const c of latest.values()) {
      saveRule(store, {
        type: 'merchant',
        text: c.merchant,
        kind: c.kind,
        categoryId: c.categoryId!,
        learned: true,
        private: privateAccounts.has(c.accountId),
      });
    }
  });
  return latest.size;
}

// -- applying to past transactions -------------------------------------------------------

function candidates(store: Store, kind: CatKind): Transaction[] {
  return store.read
    .select()
    .from(transactions)
    .where(and(eq(transactions.deleted, false), eq(transactions.kind, kind)))
    .all();
}

/** Transactions a rule would apply to that are in another category (or none). */
export function transactionsForRule(
  store: Store,
  rule: Pick<CategoryRule, 'type' | 'match' | 'kind' | 'categoryId'>,
  exceptId?: string,
): Transaction[] {
  return candidates(store, rule.kind).filter(
    (t) => t.id !== exceptId && t.categoryId !== rule.categoryId && ruleMatches(rule, t.merchant ?? '', t.note ?? ''),
  );
}

/** Other transactions with this payee, in another category than `categoryId` (for "change the others too"). */
export function samePayeeElsewhere(store: Store, merchant: string, kind: CatKind, categoryId: string, exceptId?: string): Transaction[] {
  const match = merchantKey(merchant);
  if (!match) return [];
  return transactionsForRule(store, { type: 'merchant', match, kind, categoryId }, exceptId);
}

export function recategorize(store: Store, ids: string[], categoryId: string): void {
  store.batch(() => {
    for (const id of ids) store.update('transactions', id, { categoryId });
  });
}

/** What to offer after a transaction's category was changed by hand. */
export interface CorrectionOffer {
  merchant: string;
  kind: CatKind;
  categoryId: string;
  /** The payee doesn't get this category on its own yet: offer a rule. */
  offerRule: boolean;
  /** Other transactions with this payee in another category. */
  others: Transaction[];
  /** The one category all of `others` are in (null = none, or a mix). */
  othersCategoryId: string | null;
}

export function correctionOffer(store: Store, tx: Pick<Transaction, 'id' | 'merchant' | 'kind' | 'categoryId' | 'note'>): CorrectionOffer | null {
  if (tx.kind === 'transfer' || !tx.categoryId || !tx.merchant || !merchantKey(tx.merchant)) return null;
  const kind = tx.kind;
  const suggestion = suggestCategoryDetail(store, tx.merchant, kind, tx.note ?? '');
  const offerRule = suggestion?.categoryId !== tx.categoryId || (suggestion.source !== 'rule' && !suggestion.sure);
  const others = samePayeeElsewhere(store, tx.merchant, kind, tx.categoryId, tx.id);
  if (!offerRule && !others.length) return null;
  const cats = new Set(others.map((o) => o.categoryId));
  return {
    merchant: tx.merchant,
    kind,
    categoryId: tx.categoryId,
    offerRule,
    others,
    othersCategoryId: cats.size === 1 ? [...cats][0] : null,
  };
}

/** Applies a correction offer: the rule and/or the other transactions. */
export function acceptCorrection(store: Store, offer: CorrectionOffer, opts: { rule: boolean; others: boolean; accountId: string }): void {
  store.batch(() => {
    if (opts.rule) {
      const isPrivate = !!store.read.select({ p: accounts.isPrivate }).from(accounts).where(eq(accounts.id, opts.accountId)).get()?.p;
      saveRule(store, { type: 'merchant', text: offer.merchant, kind: offer.kind, categoryId: offer.categoryId, learned: true, private: isPrivate });
    }
    if (opts.others && offer.others.length) recategorize(store, offer.others.map((o) => o.id), offer.categoryId);
  });
}

// -- filling in uncategorized ----------------------------------------------------------------

export interface FillSuggestion {
  /** Payee key; one suggestion per payee and kind. */
  key: string;
  merchant: string;
  kind: CatKind;
  ids: string[];
  categoryId: string;
  source: CategorySuggestion['source'];
  sure: boolean;
}

/** Categories for transactions that have none, grouped by payee. */
export function uncategorizedSuggestions(store: Store): { total: number; suggestions: FillSuggestion[] } {
  const rows = store.read
    .select()
    .from(transactions)
    .where(and(eq(transactions.deleted, false), isNull(transactions.categoryId), inArray(transactions.kind, ['expense', 'income'])))
    .all();
  const groups = new Map<string, { merchant: string; kind: CatKind; rows: Transaction[] }>();
  for (const t of rows) {
    const kind = t.kind as CatKind;
    const key = merchantKey(t.merchant ?? '') || normalizeText(t.note ?? '').slice(0, 40);
    if (!key) continue;
    const g = groups.get(`${kind}|${key}`) ?? { merchant: t.merchant || t.note || '', kind, rows: [] };
    g.rows.push(t);
    groups.set(`${kind}|${key}`, g);
  }
  const suggestions: FillSuggestion[] = [];
  for (const [id, g] of groups) {
    const s = suggestCategoryDetail(store, g.rows[0].merchant ?? '', g.kind, g.rows[0].note ?? '');
    if (!s) continue;
    suggestions.push({
      key: id,
      merchant: g.merchant,
      kind: g.kind,
      ids: g.rows.map((r) => r.id),
      categoryId: s.categoryId,
      source: s.source,
      sure: s.sure,
    });
  }
  suggestions.sort((a, b) => b.ids.length - a.ids.length || a.merchant.localeCompare(b.merchant));
  return { total: rows.length, suggestions };
}

export function applyFillSuggestions(store: Store, picks: { ids: string[]; categoryId: string }[]): number {
  let n = 0;
  store.batch(() => {
    for (const p of picks) {
      recategorize(store, p.ids, p.categoryId);
      n += p.ids.length;
    }
  });
  return n;
}
