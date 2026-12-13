import { setFetch } from '@/ai/providers';
import type { Store } from '@/db/store';
import { createFamily, listAccounts, listCategories } from '@/repos/setup';
import { applyAiPicks, needsAi, previewText } from '@/repos/sms-capture';
import { makeStore } from '@/test/make-store';

import { buildSmsPrompt, maskSmsText, parseSmsReply, suggestWithAi, type AiSmsInput } from './ai-sms';

const TODAY = '2026-12-06';

function family() {
  const s: Store = makeStore('aaaa');
  createFamily(s, {
    familyName: 'Sharma family',
    members: [{ name: 'Karan', emoji: '😀' }],
    monthStartDay: 1,
    accounts: [
      { name: 'HDFC Savings', type: 'bank', openingBalance: 50_000_00, ownerIndex: null },
      { name: 'ICICI Card', type: 'credit_card', openingBalance: 0, ownerIndex: 0 },
      { name: 'Cash', type: 'cash', openingBalance: 2_000_00, ownerIndex: null },
    ],
  });
  const accs = listAccounts(s);
  const cats = listCategories(s);
  const id = (name: string) => accs.find((a) => a.name === name)!.id;
  const cat = (kind: 'expense' | 'income') => cats.find((c) => c.kind === kind)!;
  return { s, ctx: { accounts: accs, categories: cats }, hdfc: id('HDFC Savings'), card: id('ICICI Card'), cash: id('Cash'), cat };
}

const UPI = 'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo 9876543210@ybl\nOn 05/12/26\nRef 634512345678\nNot You?\nCall 18002586161';
const CARD = 'INR 2,499.00 spent using ICICI Bank Card XX5678 on 05-Dec-26 on AMAZON. Avl Limit: INR 47,501.00. If not you, call 1800 2662';
const SALARY =
  'Update! INR 50,000.00 deposited in HDFC Bank A/c XX1234 on 01-DEC-26 for NEFT Cr-CITI0000001-ACME TECHNOLOGIES PVT LTD-SALARY.Avl bal INR 1,23,456.78. Mail rahul.k@example.com';

const inputs = (s: Store, text: string) => previewText(s, text, TODAY).items;
const asInput = (i: { message: AiSmsInput['message']; date: string; merchant: string }): AiSmsInput => ({ message: i.message, date: i.date, merchant: i.merchant });

describe('what is sent to the AI for bank SMS', () => {
  it('masks numbers, balances and emails but keeps amounts, dates and payees', () => {
    expect(maskSmsText(CARD)).toBe(
      'INR 2,499.00 spent using ICICI Bank Card XX#### on 05-Dec-26 on AMAZON. Avl Limit: INR [hidden]. If not you, call #### ####',
    );
    const salary = maskSmsText(SALARY);
    for (const secret of ['1234', '1,23,456.78', 'rahul.k@example.com', 'CITI0000001']) expect(salary).not.toContain(secret);
    expect(salary).toContain('INR 50,000.00');
    expect(salary).toContain('01-DEC-26');
    expect(salary).toContain('ACME TECHNOLOGIES');
    expect(maskSmsText(UPI)).toBe('Sent Rs.450.00 From HDFC Bank A/C *#### To ##########@ybl On 05/12/26 Ref ############ Not You? Call ###########');
  });

  it('lists accounts and categories by short ids and leaves out a private account’s name', () => {
    const { s, ctx } = family();
    const accounts = [...ctx.accounts, { ...ctx.accounts[0], id: 'priv', name: 'Secret Kotak', isPrivate: true }];
    const prompt = buildSmsPrompt(inputs(s, CARD).map(asInput), { ...ctx, accounts });
    expect(prompt).toContain('a1: HDFC Savings (bank)');
    expect(prompt).toContain('a2: ICICI Card (credit card)');
    expect(prompt).toContain('a4: private account (bank)');
    expect(prompt).not.toContain('Secret Kotak');
    expect(prompt).toContain('#1 money out ₹2,499 · on 5 Dec 2026 · ICICI Bank · credit card · payee read by the app: "Amazon"');
    expect(prompt).not.toContain('5678');
  });
});

describe('reading the AI reply', () => {
  it('turns short ids into real ids and drops what does not fit', () => {
    const { s, ctx, card, hdfc, cat } = family();
    const items = inputs(s, [CARD, SALARY].join('\n\n')).map(asInput);
    const income = ctx.categories.filter((c) => c.kind === 'income');
    const expense = ctx.categories.filter((c) => c.kind === 'expense');
    const cref = (id: string) => `c${ctx.categories.findIndex((c) => c.id === id) + 1}`;
    const reply = `Sure! \`\`\`json
{"items":[
  {"n":1,"payee":"Amazon","account":"a2","kind":"expense","to":null,"category":"${cref(income[0].id)}","skip":false,"note":null},
  {"n":2,"payee":"Acme Technologies","account":"a1","kind":"expense","category":"${cref(cat('income').id)}"},
  {"n":7,"payee":"ghost"}
]}
\`\`\``;
    const picks = parseSmsReply(reply, items, ctx);
    expect(picks).toEqual([
      // An income category for money out is dropped.
      { index: 0, payee: 'Amazon', accountId: card, kind: 'expense', counterAccountId: null, categoryId: null, skip: false, note: null },
      // Money in can't be an expense; the income category is kept.
      { index: 1, payee: 'Acme Technologies', accountId: hdfc, kind: null, counterAccountId: null, categoryId: cat('income').id, skip: false, note: null },
    ]);
    expect(expense.length).toBeGreaterThan(0);
  });

  it('keeps a transfer only with a real other account', () => {
    const { s, ctx, hdfc, cash } = family();
    const items = inputs(s, UPI).map(asInput);
    const [ok] = parseSmsReply('{"items":[{"n":1,"account":"a1","kind":"transfer","to":"a3"}]}', items, ctx);
    expect(ok).toMatchObject({ accountId: hdfc, kind: 'transfer', counterAccountId: cash });
    const [bad] = parseSmsReply('{"items":[{"n":1,"account":"a1","kind":"transfer","to":"a1"}]}', items, ctx);
    expect(bad).toMatchObject({ kind: null, counterAccountId: null });
  });

  it('rejects a reply without JSON', () => {
    const { s, ctx } = family();
    expect(() => parseSmsReply('I cannot help with that.', inputs(s, UPI).map(asInput), ctx)).toThrow(/no suggestions/);
  });
});

describe('sending in batches', () => {
  it('numbers messages across batches and waits out a free tier limit', async () => {
    const { s, ctx } = family();
    const many = Array.from({ length: 35 }, (_, i) => UPI.replace('450.00', `${100 + i}.00`)).join('\n\n');
    const items = inputs(s, many).map(asInput);
    const prompts: string[] = [];
    let calls = 0;
    setFetch(async (_url, init) => {
      calls += 1;
      if (calls === 2) return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 });
      const body = JSON.parse(String(init?.body));
      const prompt: string = body.contents[0].parts[0].text;
      prompts.push(prompt);
      const nums = [...prompt.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]));
      const text = JSON.stringify({ items: nums.map((n) => ({ n, payee: `Payee ${n}`, kind: 'expense' })) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    });
    const steps: boolean[] = [];
    const r = await suggestWithAi({ provider: 'gemini', model: 'gemini-flash-latest' }, 'key', items, ctx, (p) => steps.push(!!p.waiting), {
      retryWaitMs: 0,
    });
    expect(r.error).toBeNull();
    expect(r.picks).toHaveLength(35);
    expect(r.picks[34]).toMatchObject({ index: 34, payee: 'Payee 35' });
    expect(prompts[1]).toMatch(/^#21 /m);
    expect(steps).toContain(true);
  });

  it('splits a batch that times out and goes on with the rest', async () => {
    const { s, ctx } = family();
    const many = Array.from({ length: 45 }, (_, i) => UPI.replace('450.00', `${100 + i}.00`)).join('\n\n');
    const items = inputs(s, many).map(asInput);
    const sizes: number[] = [];
    setFetch(async (_url, init) => {
      const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
      const nums = [...prompt.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]));
      sizes.push(nums.length);
      // The second batch of 20 (#21-#40) is too slow; halves of it are fine.
      if (nums[0] === 21 && nums.length === 20) throw new Error('timed out');
      const text = JSON.stringify({ items: nums.map((n) => ({ n, payee: `Payee ${n}`, kind: 'expense' })) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    });
    const r = await suggestWithAi({ provider: 'gemini', model: 'gemini-flash-latest' }, 'key', items, ctx);
    expect(sizes).toEqual([20, 20, 10, 10, 5]);
    expect(r).toMatchObject({ failed: 0, error: null });
    expect(r.picks).toHaveLength(45);
  });

  it('leaves out messages that keep failing and fills in the rest', async () => {
    const { s, ctx } = family();
    const many = Array.from({ length: 25 }, (_, i) => UPI.replace('450.00', `${100 + i}.00`)).join('\n\n');
    const items = inputs(s, many).map(asInput);
    setFetch(async (_url, init) => {
      const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
      const nums = [...prompt.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]));
      if (nums.includes(3)) return new Response('{}', { status: 503 });
      const text = JSON.stringify({ items: nums.map((n) => ({ n, payee: `Payee ${n}`, kind: 'expense' })) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    });
    const r = await suggestWithAi({ provider: 'gemini', model: 'gemini-flash-latest' }, 'key', items, ctx);
    // #1-#20, #1-#10 and #1-#5 fail; #6-#25 still get filled in.
    expect(r.failed).toBe(5);
    expect(r.error).toMatch(/busy/);
    expect(r.picks.map((p) => p.index)).toEqual(Array.from({ length: 20 }, (_, i) => i + 5));
  });

  it('stops when the service keeps failing', async () => {
    const { s, ctx } = family();
    const many = Array.from({ length: 45 }, (_, i) => UPI.replace('450.00', `${100 + i}.00`)).join('\n\n');
    let calls = 0;
    setFetch(async () => {
      calls += 1;
      throw new Error('Network request failed');
    });
    const r = await suggestWithAi({ provider: 'gemini', model: 'gemini-flash-latest' }, 'key', inputs(s, many).map(asInput), ctx);
    expect(calls).toBe(4);
    expect(r.failed).toBe(45);
    expect(r.error).toMatch(/Could not reach/);
  });

  it('asks Gemini to think briefly, and asks again without that if the model refuses it', async () => {
    const { s, ctx } = family();
    const bodies: { generationConfig: { thinkingConfig?: unknown } }[] = [];
    setFetch(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      if (body.generationConfig.thinkingConfig) {
        return new Response(JSON.stringify({ error: { message: 'Thinking is not supported by this model.' } }), { status: 400 });
      }
      const text = JSON.stringify({ items: [{ n: 1, payee: 'Shop', kind: 'expense' }] });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    });
    const r = await suggestWithAi({ provider: 'gemini', model: 'gemini-2.0-flash' }, 'key', inputs(s, UPI).map(asInput), ctx);
    expect(r.picks).toHaveLength(1);
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingBudget: 512 });
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
  });

  it('stops between requests when asked, keeping what came back', async () => {
    const { s, ctx } = family();
    const many = Array.from({ length: 45 }, (_, i) => UPI.replace('450.00', `${100 + i}.00`)).join('\n\n');
    const controller = new AbortController();
    let calls = 0;
    setFetch(async (_url, init) => {
      calls += 1;
      const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
      const nums = [...prompt.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]));
      controller.abort();
      const text = JSON.stringify({ items: nums.map((n) => ({ n, payee: `Payee ${n}`, kind: 'expense' })) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
    });
    const r = await suggestWithAi({ provider: 'gemini', model: 'm' }, 'key', inputs(s, many).map(asInput), ctx, undefined, { signal: controller.signal });
    expect(calls).toBe(1);
    expect(r.stopped).toBe(true);
    expect(r.picks).toHaveLength(20);
  });

  it('returns what it has when a batch keeps failing', async () => {
    const { s, ctx } = family();
    setFetch(async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }));
    const r = await suggestWithAi({ provider: 'gemini', model: 'm' }, 'key', inputs(s, UPI).map(asInput), ctx);
    expect(r.picks).toEqual([]);
    expect(r.error).toMatch(/API key was not accepted/);
  });
});

describe('applying the AI suggestions', () => {
  it('fills in what the app was unsure of and leaves it for review', () => {
    const { s, card, hdfc, cash, cat } = family();
    const items = previewText(s, [UPI, CARD].join('\n\n'), TODAY).items;
    const asked = items.filter(needsAi);
    expect(asked.length).toBe(2);
    const grocery = cat('expense').id;
    const next = applyAiPicks(s, items, asked, [
      { index: 0, payee: 'Ramesh Kumar', accountId: hdfc, kind: 'transfer', counterAccountId: cash, categoryId: null, skip: false, note: 'ATM?' },
      { index: 1, payee: 'Amazon India', accountId: card, kind: 'expense', counterAccountId: null, categoryId: grocery, skip: true, note: 'declined' },
    ]);
    // The UPI id payee is replaced; the account was read surely from its digits, so it stays.
    expect(next[0]).toMatchObject({ merchant: 'Ramesh Kumar', kind: 'transfer', counterAccountId: cash, categoryId: null, ai: { note: 'ATM?', skipped: false } });
    // A payee the app read well is kept; a skip unticks it.
    expect(next[1]).toMatchObject({ merchant: 'Amazon', include: false, ai: { skipped: true } });
    expect(next.filter(needsAi)).toEqual([]);
  });
});
