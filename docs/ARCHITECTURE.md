# Architecture

## Stack

| Concern | Choice |
|---|---|
| App | Expo SDK 58 · React Native · TypeScript · Expo Router (file routes in `src/app/`) |
| UI | React Native Paper (Material 3, light/dark), `react-native-gifted-charts` (SVG) |
| Storage | `expo-sqlite` with **SQLCipher** + Drizzle ORM (schema in `src/db/schema.ts`, SQL migrations in `drizzle/`) |
| Crypto | `@noble/hashes` (scrypt, SHA-256), `@noble/ciphers` (XChaCha20-Poly1305), `expo-crypto` for the secure RNG |
| Device | `expo-secure-store` (Keystore), `expo-local-authentication`, `expo-notifications`, `expo-file-system`, `expo-sharing`, `expo-document-picker` |
| Statement files | `papaparse` (CSV), `fflate` (unzips .xlsx), a small built-in reader for old .xls (BIFF8) |
| Tests | Jest on Node, with `better-sqlite3` running the **same schema and migrations** |

## Folders

```
src/
  app/        screens (Expo Router). (tabs)/ = Home, Activity, Budgets, More
  domain/     pure logic: money, dates, periods, budgets, recurring, insights
  db/         schema, Store (the single write path), client (opens the encrypted DB)
  repos/      queries & use-cases: setup, transactions, reports, budgets, recurring, dashboard
  sync/       hybrid logical clock, encrypted envelope, family sync & backup
  backup/     CSV export/import
  import/     bank statements: file readers (CSV, .xlsx, .xls, HTML), column detection, narration parsing
  platform/   device glue: secure storage, files/share sheet, reminders, lock, startup tasks
  ui/         theme, shared components, charts, React hooks (useQuery, useStore)
  seed/       default Indian categories and account types
drizzle/      generated SQL migrations
```

`domain/`, `db/`, `repos/`, `sync/` and `backup/` do not import React Native, so they are unit-tested on Node.

## Data model

Money is stored as **integer paise**. Dates are local `YYYY-MM-DD` strings.

Synced family tables (`members`, `accounts`, `categories`, `transactions`, `budgets`, `recurring_rules`,
`family_settings`) all have `id`, `hlc` (latest change) and `deleted` (tombstone). Rows are never hard-deleted, so
deletions sync too.

Phone-only tables:
- `crdt_fields`: the newest value and timestamp of every synced field.
- `sync_peers`: what each partner phone has already seen.
- `device_kv`: device settings such as lock, hide amounts, node id and which member is "me".

## Sync design

1. **Single write path.** Every insert, update or delete goes through `Store` (`src/db/store.ts`):
   1. It ticks a **hybrid logical clock** (wall-clock ms + counter + device id, encoded so that string order = time order).
   2. It writes each changed field into `crdt_fields`.
   3. It **materializes** the visible row from those fields.
2. **Merge = per-field last-writer-wins.** An incoming change is applied only if its timestamp is newer than the stored
   one for that field. Merging is therefore idempotent, commutative and convergent. Two phones editing different fields
   of the same transaction keep both edits.
3. **Knowledge vectors.** Each phone reports the newest timestamp it holds per device. A sync file contains only changes
   above the partner's last reported knowledge, plus the sender's own knowledge so the reply can be incremental.
   Relaying through a third phone works.
4. **Deterministic ids where duplicates could appear:**
   - default categories `cat-<key>`
   - budgets `budget-<category>`
   - auto-posted recurring items `rec-<rule>-<date>`
   - imported statement rows `imp-<hash of account, date, amount, direction, reference or narration, n-th occurrence>`

   Two phones doing the same thing offline therefore converge to one row.
5. **Private accounts** (and their transactions and rules) are filtered out of sync files. Making one shared re-stamps its
   history so the partner receives it. Shared → private is not allowed, because the partner already has the data.
6. **Forward compatibility.** Fields for columns this app version doesn't know are kept in `crdt_fields`, and they appear
   after an upgrade.

Transport is pluggable. Phase 1 uses files through the share sheet. Phase 2 adds a LAN transport (QR pairing, TCP) that
carries exactly the same change sets.

## Encryption

- **Database:** SQLCipher with a random 256-bit key, created on first launch and stored in the Android Keystore via
  `expo-secure-store` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Android auto-backup is disabled.
- **Sync files & backups:** the `FMM1` envelope is magic bytes | header JSON (kind, familyId, device, KDF params) |
  24-byte nonce | XChaCha20-Poly1305 ciphertext.
  - The header is authenticated as associated data, so it can't be altered.
  - The key is `scrypt(passphrase, salt = SHA-256("family-money:" + familyId), N=2^14, r=8, p=1)`. It is derived once per
    phone and cached in secure storage; the passphrase itself is never stored.
  - A wrong passphrase or a tampered file fails authentication.

## Verification

- `npm test`: 66 unit tests.
  - Money/lakh-crore formatting, salary-cycle periods, budget pace, month-end recurring dates, insights.
  - HLC ordering; two phones converging after concurrent edits in any order; relay through a third phone; private-account
    filtering; malformed-change rejection.
  - Envelope round-trip, wrong passphrase, tampering.
  - Join, sync both ways and restore through the real file format; CSV round-trip and duplicate skipping.
  - Statement import: `.xls` (including a 600-row file with continued shared strings), `.xlsx`, HTML and CSV fixtures; Indian date/amount formats; narration → merchant; duplicate and re-import detection; balance reconciliation.
  - Recurring posting that is idempotent across runs.
- `npm run typecheck`, `npm run lint`.
- The web preview (`npm run web`) was driven with Playwright through the full flow:
  - onboarding, adding expenses, home, activity, budgets, recurring, sync file export, CSV export, dark mode;
  - a second browser **joining with the sync file** (wrong passphrase rejected, right one imports).
