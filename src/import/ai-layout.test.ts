import { complete, listModels, setFetch } from '@/ai/providers';
import { utf8Encode } from '@/lib/bytes';

import { buildAiPrompt, maskCell, parseLayoutReply, suggestLayoutWithAi } from './ai-layout';
import { readTable } from './table';

const csv = `HDFC BANK Ltd.,,,,
Name: RAHUL KUMAR,,,,
Address: 12 MG Road Pune 411001,,,,
Account No : 50100012345678,,Email: rahul@example.com,,
Date,Narration,Chq./Ref.No.,Withdrawal Amt.,Deposit Amt.,Closing Balance
02/11/26,UPI-SWIGGY-swiggy@ybl-634512345678,0000634512345678,450.00,,12000.00
03/11/26,NEFT CR-ACME-SALARY,CITIN26120212345,,50000.00,62000.00`;
const table = readTable(utf8Encode(csv), 'statement.csv');

describe('what is sent to the AI from a PDF statement', () => {
  it('hides a name printed on its own line', () => {
    const t = readTable(
      utf8Encode(`Statement of Account,,,
MR RAHUL VERMA,,,
Date,Narration,Withdrawal,Balance
02/11/26,UPI-SWIGGY,450.00,12000.00
03/11/26,UPI-ZOMATO,250.00,11750.00`),
    );
    const prompt = buildAiPrompt(t, {});
    expect(prompt).not.toContain('RAHUL');
    expect(prompt).toContain('Statement of Account');
  });
});

describe('what is sent to the AI', () => {
  it('masks numbers, emails and UPI ids but keeps dates and amounts', () => {
    expect(maskCell('UPI-SWIGGY-swiggy@ybl-634512345678')).toBe('UPI-SWIGGY-xx@xx-############');
    expect(maskCell('02/11/26')).toBe('02/11/26');
    expect(maskCell('1,23,456.78')).toBe('1,23,456.78');
    expect(maskCell('Account No : 50100012345678')).toBe('Account No : ##############');
  });

  it('hides names, addresses, account numbers and references', () => {
    const prompt = buildAiPrompt(table, { fileName: 'Acct_50100012345678.csv', accountType: 'bank' });
    for (const secret of ['RAHUL', 'MG Road', '411001', '50100012345678', 'rahul@example.com', '634512345678', 'swiggy@ybl', '26120212345']) {
      expect(prompt).not.toContain(secret);
    }
    expect(prompt).toContain('"Withdrawal Amt."');
    expect(prompt).toContain('"450.00"');
    expect(prompt).toContain('4: ["Date","Narration"');
  });
});

describe('reading the AI reply', () => {
  it('accepts JSON in a code fence and builds a layout', () => {
    const r = parseLayoutReply(
      'Here you go:\n```json\n{"headerRow":4,"date":0,"description":1,"debit":3,"credit":4,"amount":null,"drCr":null,"balance":5,"reference":2,"dateOrder":"DMY","outflowSign":"negative","decimal":".","bankName":"HDFC Bank","note":null}\n```',
      table,
    );
    expect(r.headerRow).toBe(4);
    expect(r.layout).toMatchObject({ date: 0, description: 1, debit: 3, credit: 4, amount: null, balance: 5, reference: 2 });
    expect(r.bankName).toBe('HDFC Bank');
  });

  it('rejects replies without an amount column or without JSON', () => {
    expect(() => parseLayoutReply('{"headerRow":4,"date":0,"description":1,"debit":null,"credit":null,"amount":null}', table)).toThrow(/amount/);
    expect(() => parseLayoutReply('Sorry, I cannot help', table)).toThrow(/no layout/);
  });

  it('drops columns that are not in the file and fills in odd values', () => {
    const r = parseLayoutReply('{"headerRow":4,"date":0,"description":1,"amount":3,"balance":42,"dateOrder":"dd/mm","decimal":"."}', table);
    expect(r.layout).toMatchObject({ amount: 3, balance: null, dateOrder: 'DMY', outflowSign: 'negative' });
  });
});

describe('providers', () => {
  const reply = '{"headerRow":4,"date":0,"description":1,"debit":3,"credit":4,"balance":5,"dateOrder":"DMY","outflowSign":"negative","decimal":"."}';
  let calls: { url: string; init: RequestInit }[] = [];
  const respond = (body: unknown, status = 200) =>
    setFetch(async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status });
    });
  beforeEach(() => {
    calls = [];
  });

  it('Gemini: generateContent with the key in a header and JSON output', async () => {
    respond({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: reply }] } }] });
    const r = await suggestLayoutWithAi({ provider: 'gemini', model: 'models/gemini-flash-latest' }, 'k1', table);
    expect(r.layout.balance).toBe(5);
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent');
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe('k1');
    expect(JSON.parse(String(calls[0].init.body)).generationConfig.responseMimeType).toBe('application/json');
  });

  it('Claude: Messages API, text blocks only', async () => {
    respond({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: reply }] });
    const text = await complete({ provider: 'anthropic', model: 'claude-opus-5-5' }, 'k2', { system: 's', prompt: 'p' });
    expect(text).toBe(reply);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect((calls[0].init.headers as Record<string, string>)['x-api-key']).toBe('k2');
  });

  it('OpenAI-compatible (OpenRouter, Groq, custom): chat completions with a bearer key', async () => {
    respond({ choices: [{ message: { content: reply } }] });
    await complete({ provider: 'custom', model: 'mistral-small-latest', baseUrl: 'https://api.mistral.ai/v1/' }, 'k3', { system: 's', prompt: 'p' });
    expect(calls[0].url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer k3');
  });

  it('lists OpenRouter models with free ones first', async () => {
    respond({
      data: [
        { id: 'openai/gpt-x', pricing: { prompt: '0.000002', completion: '0.000008' } },
        { id: 'meta/llama:free', pricing: { prompt: '0', completion: '0' } },
      ],
    });
    const models = await listModels({ provider: 'openrouter', model: '' }, 'k4');
    expect(models.map((m) => [m.id, m.free])).toEqual([
      ['meta/llama:free', true],
      ['openai/gpt-x', false],
    ]);
  });

  it('explains common failures in plain words', async () => {
    respond({ error: { message: 'quota' } }, 429);
    await expect(complete({ provider: 'gemini', model: 'gemini-flash-latest' }, 'k', { system: 's', prompt: 'p' })).rejects.toThrow(/wait a minute/i);
    respond({ error: { message: 'bad key' } }, 401);
    await expect(complete({ provider: 'groq', model: 'x' }, 'k', { system: 's', prompt: 'p' })).rejects.toThrow(/not accepted/);
    await expect(complete({ provider: 'groq', model: 'x' }, null, { system: 's', prompt: 'p' })).rejects.toThrow(/API key/);
  });
});
