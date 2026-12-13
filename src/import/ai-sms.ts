import { z } from 'zod';

import { AiError, complete, type AiConfig } from '@/ai/providers';
import type { Account, Category, TxKind } from '@/db/schema';
import { formatDate } from '@/domain/dates';
import { formatINR } from '@/domain/money';

import type { BankMessage } from './sms';

/**
 * Asks an AI model to file bank, card and UPI messages the phone wasn't sure about: who the payee is,
 * which of the family's accounts it is, expense / income / transfer, and the category. Only suggestions
 * come back; they are checked against the family's own accounts and categories, and the person still
 * reviews every message before anything is added.
 *
 * What is sent (shown to the person first): the account and category names (a private account's name is
 * left out), and each message with account, card, reference and phone numbers masked and balances hidden.
 */

/** Messages per request: small enough for free tiers, big enough to keep the number of requests low. */
export const AI_BATCH = 30;

/** One message as the model sees it. */
export interface AiSmsInput {
  message: BankMessage;
  date: string;
  merchant: string;
}

/** What the model suggests for one message; ids are the family's real ids, already checked. */
export interface AiPick {
  /** Position in the list that was sent. */
  index: number;
  payee: string | null;
  accountId: string | null;
  kind: TxKind | null;
  counterAccountId: string | null;
  categoryId: string | null;
  skip: boolean;
  note: string | null;
}

export interface AiSmsContext {
  accounts: Account[];
  categories: Category[];
}

// -- masking ------------------------------------------------------------------------------

const LETTERS = 'abcdefghij';
const tag = (i: number) => `\u0001${String(i).replace(/\d/g, (d) => LETTERS[Number(d)])}\u0001`;

/** Hides balances, account / card / reference / phone numbers and email addresses; keeps amounts, dates and payees. */
export function maskSmsText(text: string): string {
  const kept: string[] = [];
  const hold = (s: string) => tag(kept.push(s) - 1);
  let t = text.replace(/\s+/g, ' ').trim();
  // Balances and limits.
  t = t.replace(
    /\b((?:avl|avbl|avail|available|total|closing|current|net)?\.?\s*(?:bal(?:ance)?|lmt|limit)\b\.?\s*(?:is\s*)?[:-]?\s*(?:rs\.?|inr|₹)?\s*)[\d,]+(?:\.\d+)?/gi,
    (_, label: string) => `${label}[hidden]`,
  );
  // Amounts and dates stay as they are.
  t = t.replace(/(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d+)?/gi, hold);
  t = t.replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b|\b\d{1,2}[-\s]?[a-z]{3}[-\s,]*\d{2,4}\b/gi, hold);
  // Email addresses (a UPI id has no dot after the @, and its letters often name the merchant).
  t = t.replace(/[\w.+-]+@[a-z0-9-]+\.[a-z.]{2,}/gi, 'xx@xx');
  // Account and card digits: XX1234, *1234.
  t = t.replace(/([xX*]+)(\d{2,})/g, (_, x: string, d: string) => x + '#'.repeat(d.length));
  // Any other run of 4 or more digits: references, phones, account numbers.
  t = t.replace(/\d[\d -]*\d/g, (m) => (m.replace(/\D/g, '').length >= 4 ? m.replace(/\d/g, '#') : m));
  return t.replace(/\u0001([a-j]+)\u0001/g, (_, i: string) => kept[Number(i.replace(/[a-j]/g, (c) => String(LETTERS.indexOf(c))))]);
}

// -- prompt -------------------------------------------------------------------------------

const usable = (a: Account) => a.type !== 'investment' && a.type !== 'loan';

interface Refs {
  accounts: Map<string, Account>;
  categories: Map<string, Category>;
}

function refsFor(ctx: AiSmsContext): Refs {
  return {
    accounts: new Map(ctx.accounts.filter(usable).map((a, i) => [`a${i + 1}`, a])),
    categories: new Map(ctx.categories.map((c, i) => [`c${i + 1}`, c])),
  };
}

const instrumentLabel: Record<NonNullable<BankMessage['instrument']>, string> = {
  account: 'bank account',
  debit_card: 'debit card',
  credit_card: 'credit card',
  card: 'card',
  wallet: 'wallet',
};

function familyText(ctx: AiSmsContext, refs: Refs): string {
  const byId = new Map(ctx.categories.map((c) => [c.id, c]));
  const catLine = ([ref, c]: [string, Category]) => {
    const parent = c.parentId ? byId.get(c.parentId) : undefined;
    return `${ref}: ${parent ? `${parent.name} > ` : ''}${c.name}`;
  };
  const cats = [...refs.categories];
  return [
    'Accounts:',
    ...[...refs.accounts].map(([ref, a]) => `${ref}: ${a.isPrivate ? 'private account' : a.name} (${a.type.replace('_', ' ')})`),
    '',
    'Expense categories:',
    ...cats.filter(([, c]) => c.kind === 'expense').map(catLine),
    '',
    'Income categories:',
    ...cats.filter(([, c]) => c.kind === 'income').map(catLine),
  ].join('\n');
}

function messageText(item: AiSmsInput, n: number): string {
  const m = item.message;
  const facts = [
    `${m.direction === 'debit' ? 'money out' : 'money in'} ${formatINR(m.amount)}`,
    `on ${formatDate(item.date)}`,
    m.bank || null,
    m.instrument ? instrumentLabel[m.instrument] : null,
    item.merchant ? `payee read by the app: "${item.merchant}"` : 'payee not read',
  ].filter(Boolean);
  return `#${n} ${facts.join(' · ')}\n${maskSmsText(m.text)}`;
}

/** The exact text sent for these messages (shown to the person before sending). */
export function buildSmsPrompt(items: AiSmsInput[], ctx: AiSmsContext, from = 0): string {
  const refs = refsFor(ctx);
  return `${familyText(ctx, refs)}\n\nMessages:\n${items.map((item, i) => messageText(item, from + i + 1)).join('\n\n')}`;
}

const SYSTEM = `You help a family money app (mostly used in India) file bank, credit card, wallet and UPI SMS messages correctly.
You get the family's accounts and categories, each with a short id, then numbered messages. Each message starts with what the app read from it (direction, amount, date, bank, instrument, payee). Account, card, reference and phone numbers are masked with #, and balances are hidden; ignore that.
For every message decide:
- payee: who was paid (money out) or who paid (money in), as a short readable name such as "Swiggy", "Amazon", "Ramesh Kumar" or "Acme Technologies", from the merchant, UPI id or narration. null if the message doesn't say.
- account: the id of the family's account the message is about. Match the bank name and the type: credit card spends and card payments received go to a credit card account; A/c debits and credits, debit card and UPI from a bank go to a bank account; wallet messages to a wallet. null if none fits or two fit equally.
- kind: "expense" or "income" normally; "transfer" when money moves between the family's own accounts: paying a credit card bill, ATM cash (to the cash account), moving money to their own other bank account or wallet. Money out is never "income" and money in is never "expense" (a refund or cashback received is income).
- to: for a transfer, the id of the family's other account (where money out went, or where money in came from); null otherwise. If you can't tell which account, use kind "expense" or "income" instead.
- category: for expense or income, the id of the best category of that kind (prefer a specific subcategory). Salary, interest, refunds and cashback are income categories. null for a transfer or when nothing fits.
- skip: true only when the message is not a completed transaction: failed, declined, reversed, a reminder of a payment still to come, a request, a mandate or autopay set-up, an offer. Otherwise false.
- note: a few words when something is worth flagging (why skipped, a refund, looks like a duplicate); otherwise null.
Reply with only a JSON object: {"items":[{"n":1,"payee":"...","account":"a1","kind":"expense","to":null,"category":"c4","skip":false,"note":null}]} with one entry for every message number.`;

// -- reply --------------------------------------------------------------------------------

const ref = z.string().nullable().optional().default(null).catch(null);
const ItemSchema = z.object({
  n: z.coerce.number().int(),
  payee: ref,
  account: ref,
  kind: z.enum(['expense', 'income', 'transfer']).nullable().optional().default(null).catch(null),
  to: ref,
  category: ref,
  skip: z.boolean().optional().default(false).catch(false),
  note: ref,
});
const ReplySchema = z.object({ items: z.array(z.unknown()) });

/**
 * Reads the model's reply for messages numbered from `from + 1`: ids are turned back into the family's real
 * ids, and anything that doesn't fit (an unknown id, a category of the wrong kind, money out as income) is dropped.
 */
export function parseSmsReply(reply: string, items: AiSmsInput[], ctx: AiSmsContext, from = 0): AiPick[] {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiError('The AI reply had no suggestions in it. Try again or pick another model.');
  let json: unknown;
  try {
    json = JSON.parse(reply.slice(start, end + 1));
  } catch {
    throw new AiError('The AI reply was not valid JSON. Try again or pick another model.');
  }
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) throw new AiError('The AI reply was not in the expected form. Try again or pick another model.');

  const refs = refsFor(ctx);
  const picks = new Map<number, AiPick>();
  for (const raw of parsed.data.items) {
    const r = ItemSchema.safeParse(raw);
    if (!r.success) continue;
    const index = r.data.n - from - 1;
    const item = items[index];
    if (!item || picks.has(index)) continue;
    const out = item.message.direction === 'debit';
    const natural: TxKind = out ? 'expense' : 'income';

    const account = r.data.account ? refs.accounts.get(r.data.account.trim()) : undefined;
    const counter = r.data.to ? refs.accounts.get(r.data.to.trim()) : undefined;
    let kind: TxKind | null = r.data.kind === 'transfer' || r.data.kind === natural ? r.data.kind : null;
    if (kind === 'transfer' && (!counter || counter.id === account?.id)) kind = null;
    const category = r.data.category ? refs.categories.get(r.data.category.trim()) : undefined;
    const payee = r.data.payee?.trim().slice(0, 60) || null;

    picks.set(index, {
      index,
      payee,
      accountId: account?.id ?? null,
      kind,
      counterAccountId: kind === 'transfer' ? counter!.id : null,
      categoryId: kind !== 'transfer' && category && category.kind === natural ? category.id : null,
      skip: r.data.skip,
      note: r.data.note?.trim().slice(0, 80) || null,
    });
  }
  return [...picks.values()];
}

// -- sending ------------------------------------------------------------------------------

export interface AiProgress {
  done: number;
  total: number;
  /** Waiting before retrying after the service said "too many requests". */
  waiting?: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends the messages in batches and returns every pick. A free tier's "too many requests" is waited out
 * (twice at most per batch); if a batch still fails, the picks so far are returned with the error.
 */
export async function suggestWithAi(
  config: AiConfig,
  apiKey: string | null,
  items: AiSmsInput[],
  ctx: AiSmsContext,
  onProgress?: (p: AiProgress) => void,
  opts: { retryWaitMs?: number } = {},
): Promise<{ picks: AiPick[]; error: string | null }> {
  const picks: AiPick[] = [];
  for (let from = 0; from < items.length; from += AI_BATCH) {
    const batch = items.slice(from, from + AI_BATCH);
    onProgress?.({ done: from, total: items.length });
    for (let attempt = 0; ; attempt++) {
      try {
        const reply = await complete(config, apiKey, { system: SYSTEM, prompt: buildSmsPrompt(batch, ctx, from), json: true, maxTokens: 8000 });
        picks.push(...parseSmsReply(reply, batch, ctx, from).map((p) => ({ ...p, index: p.index + from })));
        break;
      } catch (e) {
        const limited = e instanceof AiError && e.status === 429;
        if (limited && attempt < 2) {
          onProgress?.({ done: from, total: items.length, waiting: true });
          await sleep(opts.retryWaitMs ?? 30_000);
          continue;
        }
        return { picks, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }
  onProgress?.({ done: items.length, total: items.length });
  return { picks, error: null };
}
