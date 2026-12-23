import Papa from 'papaparse';

import type { Store } from '@/db/store';
import { paiseToInput, parseRupeesToPaise } from '@/domain/money';
import { listTransactions, type TxFilter } from '@/repos/transactions';
import { listAccounts, listCategories, listMembers } from '@/repos/setup';
import type { TxKind } from '@/db/schema';

export const CSV_COLUMNS = ['Date', 'Type', 'Amount', 'Category', 'Account', 'To account', 'Paid by', 'Merchant', 'Note', 'Shared', 'Source', 'For', 'Pay back'] as const;

/** Transactions as CSV that opens in Excel or Google Sheets. Amounts are rupees. */
export function transactionsToCsv(store: Store, filter: TxFilter = {}): string {
  const cats = new Map(listCategories(store).map((c) => [c.id, c.name]));
  const accs = new Map(listAccounts(store, true).map((a) => [a.id, a.name]));
  const mems = new Map(listMembers(store).map((m) => [m.id, m.name]));
  const rows = listTransactions(store, { ...filter, limit: 1_000_000 })
    .slice()
    .reverse()
    .map((t) => [
      t.date,
      t.kind,
      paiseToInput(t.amount),
      t.categoryId ? cats.get(t.categoryId) ?? '' : '',
      accs.get(t.accountId) ?? '',
      t.toAccountId ? accs.get(t.toAccountId) ?? '' : '',
      t.memberId ? mems.get(t.memberId) ?? '' : '',
      t.merchant ?? '',
      t.note ?? '',
      t.isShared ? 'yes' : 'no',
      t.source,
      t.forMemberId ? mems.get(t.forMemberId) ?? '' : '',
      t.payBack ? 'yes' : 'no',
    ]);
  // Prefix a BOM so Excel detects UTF-8 (₹ and Indian-language text).
  return '﻿' + Papa.unparse({ fields: [...CSV_COLUMNS], data: rows });
}

export interface CsvImportResult {
  imported: number;
  skippedDuplicates: number;
  errors: { line: number; message: string }[];
  createdAccounts: string[];
}

/**
 * Imports transactions from this app's CSV format (columns by name, extra columns ignored).
 * Rows identical to existing ones (date, amount, type, account, merchant) are skipped,
 * so importing the same file twice is safe.
 */
export function importTransactionsCsv(store: Store, text: string): CsvImportResult {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: true });
  const result: CsvImportResult = { imported: 0, skippedDuplicates: 0, errors: [], createdAccounts: [] };
  const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();
  const cats = new Map(listCategories(store).map((c) => [norm(c.name), c.id]));
  const accs = new Map(listAccounts(store, true).map((a) => [norm(a.name), a.id]));
  const mems = new Map(listMembers(store).map((m) => [norm(m.name), m.id]));
  const existing = new Set(
    listTransactions(store, { limit: 1_000_000 }).map((t) => `${t.date}|${t.amount}|${t.kind}|${t.accountId}|${norm(t.merchant ?? '')}`),
  );

  const accountFor = (name: string): string => {
    const key = norm(name) || 'imported';
    let id = accs.get(key);
    if (!id) {
      id = store.insert('accounts', { name: name.trim() || 'Imported', type: 'bank', openingBalance: 0 });
      accs.set(key, id);
      result.createdAccounts.push(name.trim() || 'Imported');
    }
    return id;
  };

  store.batch(() => {
    parsed.data.forEach((row, i) => {
      const line = i + 2;
      const date = (row.Date ?? '').trim();
      const kind = norm(row.Type) as TxKind;
      const amount = parseRupeesToPaise(row.Amount ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return result.errors.push({ line, message: 'Date must be YYYY-MM-DD' });
      if (!['expense', 'income', 'transfer'].includes(kind)) return result.errors.push({ line, message: 'Type must be expense, income or transfer' });
      if (!amount) return result.errors.push({ line, message: 'Invalid amount' });
      const accountId = accountFor(row.Account ?? '');
      const toAccountId = kind === 'transfer' ? accountFor(row['To account'] ?? '') : null;
      const merchant = (row.Merchant ?? '').trim() || null;
      const dedupeKey = `${date}|${amount}|${kind}|${accountId}|${norm(merchant ?? '')}`;
      if (existing.has(dedupeKey)) {
        result.skippedDuplicates += 1;
        return;
      }
      existing.add(dedupeKey);
      store.insert('transactions', {
        date,
        kind,
        amount,
        accountId,
        toAccountId,
        categoryId: kind === 'transfer' ? null : cats.get(norm(row.Category)) ?? null,
        memberId: mems.get(norm(row['Paid by'])) ?? null,
        forMemberId: kind === 'expense' ? mems.get(norm(row.For)) ?? null : null,
        payBack: kind !== 'income' && norm(row['Pay back']) === 'yes',
        merchant,
        note: (row.Note ?? '').trim() || null,
        isShared: norm(row.Shared) !== 'no',
        source: 'import',
        createdAt: new Date().toISOString(),
      });
      result.imported += 1;
    });
  });
  return result;
}
