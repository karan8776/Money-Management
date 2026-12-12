import { eq } from 'drizzle-orm';

import { accounts, categories, members, transactions } from '@/db/schema';
import type { Store } from '@/db/store';
import { fakeClock, makeStore } from '@/test/make-store';

import {
  deriveKey,
  familyKdf,
  NotAnEnvelopeError,
  openJson,
  randomKdf,
  readEnvelopeHeader,
  sealJson,
  WrongPassphraseError,
} from './envelope';
import { decodeHlc, encodeHlc, HybridClock } from './hlc';

describe('hybrid logical clock', () => {
  it('encodes so that string order equals time order', () => {
    const a = encodeHlc({ wall: 1000, counter: 0, node: 'aa' });
    const b = encodeHlc({ wall: 1000, counter: 1, node: 'aa' });
    const c = encodeHlc({ wall: 1001, counter: 0, node: 'aa' });
    expect(a < b && b < c).toBe(true);
    expect(decodeHlc(b)).toEqual({ wall: 1000, counter: 1, node: 'aa' });
  });

  it('never goes backwards, even if the wall clock does', () => {
    let t = 5000;
    const clock = new HybridClock('aa', null, () => t);
    const h1 = clock.tick();
    t = 4000;
    const h2 = clock.tick();
    expect(h2 > h1).toBe(true);
  });

  it('jumps ahead of remote timestamps', () => {
    const clock = new HybridClock('aa', null, () => 1000);
    clock.receive(encodeHlc({ wall: 9000, counter: 3, node: 'bb' }));
    expect(clock.tick() > encodeHlc({ wall: 9000, counter: 3, node: 'bb' })).toBe(true);
  });
});

describe('encrypted envelope', () => {
  const meta = { kind: 'sync' as const, familyId: 'fam1', from: 'Phone A' };

  it('round-trips with the right key and rejects the wrong one', async () => {
    const kdf = familyKdf('fam1');
    const key = await deriveKey('correct horse battery', kdf);
    const file = await sealJson({ hello: 'नमस्ते ₹' }, meta, key, kdf);
    expect(readEnvelopeHeader(file)).toMatchObject({ kind: 'sync', familyId: 'fam1', from: 'Phone A' });
    expect(openJson<{ hello: string }>(file, key).value.hello).toBe('नमस्ते ₹');

    const wrong = await deriveKey('wrong passphrase', kdf);
    expect(() => openJson(file, wrong)).toThrow(WrongPassphraseError);
  });

  it('detects tampering with the header or body', async () => {
    const kdf = randomKdf();
    const key = await deriveKey('pw', kdf);
    const file = await sealJson([1, 2, 3], meta, key, kdf);
    const tampered = file.slice();
    tampered[tampered.length - 1] ^= 1;
    expect(() => openJson(tampered, key)).toThrow(WrongPassphraseError);
    expect(() => readEnvelopeHeader(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrow(NotAnEnvelopeError);
  });

  it('derives the same family key on every phone', async () => {
    const a = await deriveKey('shared secret', familyKdf('fam9'));
    const b = await deriveKey('shared secret', familyKdf('fam9'));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

/** Sends everything `from` has that `to` lacks (what a sync file does). */
function sync(from: Store, to: Store) {
  return to.applyChanges(from.changesSince(to.knowledge(), { excludePrivate: true }));
}

function snapshot(s: Store) {
  const strip = <T extends { hlc: string }>(rows: T[]) => rows.map(({ hlc: _h, ...r }) => r).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    members: strip(s.read.select().from(members).all()),
    accounts: strip(s.read.select().from(accounts).all()),
    categories: strip(s.read.select().from(categories).all()),
    transactions: strip(s.read.select().from(transactions).all()),
  };
}

describe('store + merge', () => {
  it('records local writes and materializes rows', () => {
    const s = makeStore('aaaa');
    const id = s.insert('members', { name: 'Karan' });
    s.update('members', id, { emoji: '😎' });
    const row = s.read.select().from(members).where(eq(members.id, id)).get();
    expect(row).toMatchObject({ name: 'Karan', emoji: '😎', deleted: false });
    s.remove('members', id);
    expect(s.read.select().from(members).where(eq(members.id, id)).get()?.deleted).toBe(true);
  });

  it('notifies subscribers once per batch', () => {
    const s = makeStore('aaaa');
    const fn = jest.fn();
    s.subscribe(fn);
    s.batch(() => {
      s.insert('members', { name: 'A' });
      s.insert('members', { name: 'B' });
    });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('two phones converge after concurrent edits, in any order', () => {
    const clock = fakeClock();
    const a = makeStore('aaaa', clock.now);
    const b = makeStore('bbbb', clock.now);

    const acc = a.insert('accounts', { name: 'HDFC', type: 'bank' });
    const cat = a.insert('categories', { name: 'Groceries', kind: 'expense' });
    sync(a, b);

    // Concurrent edits to the same and different fields.
    clock.advance(10);
    a.update('accounts', acc, { name: 'HDFC Savings' });
    clock.advance(10);
    b.update('accounts', acc, { name: 'HDFC Joint', openingBalance: 5000_00 });
    b.insert('transactions', {
      date: '2026-12-01',
      amount: 450_00,
      kind: 'expense',
      accountId: acc,
      categoryId: cat,
      createdAt: '2026-12-01T10:00:00Z',
    });
    clock.advance(10);
    a.update('categories', cat, { color: '#FF0000' });
    b.remove('categories', cat);

    // Exchange in both orders on copies.
    sync(a, b);
    sync(b, a);
    expect(snapshot(a)).toEqual(snapshot(b));

    const merged = a.read.select().from(accounts).where(eq(accounts.id, acc)).get();
    expect(merged?.name).toBe('HDFC Joint'); // later write wins
    expect(merged?.openingBalance).toBe(5000_00);
    const c = a.read.select().from(categories).where(eq(categories.id, cat)).get();
    expect(c).toMatchObject({ color: '#FF0000', deleted: true }); // field-level merge
  });

  it('is idempotent and only sends what is new', () => {
    const a = makeStore('aaaa');
    const b = makeStore('bbbb');
    a.insert('members', { name: 'A' });
    expect(sync(a, b).applied).toBeGreaterThan(0);
    expect(sync(a, b).applied).toBe(0);
    expect(a.changesSince(b.knowledge(), { excludePrivate: true })).toHaveLength(0);
    a.insert('members', { name: 'B' });
    expect(a.changesSince(b.knowledge(), { excludePrivate: true }).length).toBeGreaterThan(0);
  });

  it('relays changes through a third phone', () => {
    const a = makeStore('aaaa');
    const b = makeStore('bbbb');
    const c = makeStore('cccc');
    a.insert('members', { name: 'From A' });
    sync(a, b);
    sync(b, c);
    expect(c.read.select().from(members).all().map((m) => m.name)).toEqual(['From A']);
  });

  it('keeps private accounts on the phone until made shared', () => {
    const a = makeStore('aaaa');
    const b = makeStore('bbbb');
    const priv = a.insert('accounts', { name: 'My secret savings', type: 'bank', isPrivate: true });
    a.insert('transactions', { date: '2026-12-02', amount: 100_00, kind: 'expense', accountId: priv, createdAt: 'x' });
    a.insert('accounts', { name: 'Joint', type: 'bank' });
    sync(a, b);
    expect(b.read.select().from(accounts).all().map((x) => x.name)).toEqual(['Joint']);
    expect(b.read.select().from(transactions).all()).toHaveLength(0);

    // Make it shared: restamp so the history is sent.
    a.batch(() => {
      a.update('accounts', priv, { isPrivate: false });
      a.restamp('accounts', priv);
      for (const t of a.read.select().from(transactions).where(eq(transactions.accountId, priv)).all()) a.restamp('transactions', t.id);
    });
    sync(a, b);
    expect(b.read.select().from(accounts).all()).toHaveLength(2);
    expect(b.read.select().from(transactions).all()).toHaveLength(1);
  });

  it('ignores malformed or unknown changes', () => {
    const s = makeStore('aaaa');
    const res = s.applyChanges([
      { t: 'members' as never, r: 'x', c: 'name', h: 'bad', v: '"x"' },
      { t: 'evil; drop table' as never, r: 'x', c: 'name', h: '000000000001000:00000:aa', v: '"x"' },
      { t: 'members', r: 'x', c: 'hlc', h: '000000000001000:00000:aa', v: '"x"' },
    ]);
    expect(res.applied).toBe(0);
  });

  it('waits for required fields before showing a row', () => {
    const s = makeStore('aaaa');
    s.applyChanges([{ t: 'members', r: 'm1', c: 'emoji', h: '000000000001000:00000:bb', v: '"🙂"' }]);
    expect(s.read.select().from(members).all()).toHaveLength(0);
    s.applyChanges([{ t: 'members', r: 'm1', c: 'name', h: '000000000001001:00000:bb', v: '"Wife"' }]);
    expect(s.read.select().from(members).all()[0]).toMatchObject({ name: 'Wife', emoji: '🙂' });
  });

  it('stores family settings', () => {
    const s = makeStore('aaaa');
    expect(s.getFamilySetting('monthStartDay', 1)).toBe(1);
    s.setFamilySetting('monthStartDay', 25);
    expect(s.getFamilySetting('monthStartDay', 1)).toBe(25);
    s.setDevice('theme', 'dark');
    expect(s.getDevice('theme')).toBe('dark');
  });
});
