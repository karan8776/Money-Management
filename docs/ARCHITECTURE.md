# Architecture

## Stack

| Concern | Choice |
|---|---|
| App | Expo SDK 58 · React Native · TypeScript · Expo Router (file routes in `src/app/`) |
| UI | "Ink & Lime" design system in `src/ui` (tokens, Bricolage Grotesque + Inter, kit primitives, custom SVG + Reanimated charts, haptics), React Native Paper (MD3, re-themed from the tokens) for inputs and dialogs, FlashList for long lists |
| Storage | `expo-sqlite` with **SQLCipher** + Drizzle ORM (schema in `src/db/schema.ts`, SQL migrations in `drizzle/`) |
| Crypto | `@noble/hashes` (scrypt, SHA-256), `@noble/ciphers` (XChaCha20-Poly1305), `expo-crypto` for the secure RNG |
| Device | `expo-secure-store` (Keystore), `expo-local-authentication`, `expo-notifications`, `expo-file-system`, `expo-sharing`, `expo-document-picker` |
| Statement files | `papaparse` (CSV), `fflate` (unzips .xlsx), a small built-in reader for old .xls (BIFF8) |
| Tests | Jest on Node, with `better-sqlite3` running the **same schema and migrations** |

## Folders

```
src/
  app/        screens (Expo Router). (tabs)/ = Home, Activity, Budgets, More
  domain/     pure logic: money, dates, periods, budgets, recurring, insights, goals, XIRR, asset allocation,
              categorization (payee keys, history vote, naive Bayes over payee words, rules),
              loans (EMI, amortization, prepayment, avalanche/snowball), calculators, health score, insurance premiums,
              spending patterns (weekends, merchants, lifestyle creep, subscriptions), the month in review, the
              cash-flow forecast, and income tax (old vs new regime) with per-year rules in tax-rules.ts
  db/         schema, Store (the single write path), client (opens the encrypted DB)
  repos/      queries & use-cases: setup, transactions, reports, budgets, recurring, dashboard, goals, net worth, debts,
              insurance, health score, insights feed, cash-flow forecast, tax helper, statement import, add from SMS,
              category rules and suggestions
  sync/       hybrid logical clock, encrypted envelope, family sync & backup
  backup/     CSV export/import
  import/     bank statements: file readers (CSV, .xlsx, .xls, HTML, PDF), column detection, narration parsing;
              bank / card / UPI SMS parsing (sms.ts); mutual fund CAS from CAMS / KFintech (cas.ts)
  platform/   device glue: secure storage, files/share sheet, reminders, lock, startup tasks, bank SMS reading (sms.ts)
  ui/         tokens, theme, kit/ (buttons, sheets, hero, keypad…), viz/ (charts), haptics, motion, React hooks (useQuery, useStore)
  seed/       default Indian categories and account types
drizzle/      generated SQL migrations
modules/
  sms-inbox/  local Expo module (Kotlin, Android only): reads the SMS inbox, passes new SMS to JS while the app is
              open, and hands bank SMS that arrive while it is closed to a headless JS task that saves them
```

`domain/`, `db/`, `repos/`, `sync/` and `backup/` do not import React Native, so they are unit-tested on Node.

## Data model

Money is stored as **integer paise**. Dates are local `YYYY-MM-DD` strings.

Synced family tables (`members`, `accounts`, `categories`, `transactions`, `budgets`, `recurring_rules`,
`family_settings`, `valuations`, `goals`, `goal_contributions`, `policies`) all have `id`, `hlc` (latest change) and `deleted` (tombstone). Rows are never hard-deleted, so
deletions sync too.

Money between members (`domain/between.ts`, `repos/between.ts`): `transactions.for_member_id` is who an expense was for
(null = household) and `pay_back` marks a payment that counts in the balance. The receiver (the member an expense was
for, or the owner of the account a transfer went to) owes the giver (the payer, or the owner of the account it came
from); a joint account stands for the transaction's `member_id`. The balance is always computed from the transactions,
never stored, so it converges like they do; payments in a private account stay out of the partner's. An account with
`tracked = false` is one the family only sends money to: `accountBalances` leaves it out unless asked, and SMS and
statement matching never pick it as the account a message is about (it can still be the other side of a transfer).

Investments are accounts of type `investment` (with `invest_kind`, `asset_class`, `start_date`, `maturity_date`,
`rate_bp`). Their cost is the opening balance plus net transfers; their market value is the latest row in `valuations`
(id `val-<account>-<date>`) plus every flow after that date. Any account can carry a `goal_id`; a goal's progress is the
value of its linked accounts plus its `goal_contributions` (money set aside).

A fund imported from a mutual fund CAS is linked to its account by the family setting `casFund:<hash of ISIN and
folio>` (device_kv for a private account), holding `{ accountId, name, folio, isin, units, value, valueDate, history,
useHistory }`. `history` is the fund's dated money in and out from detailed statements (`[date, paise]`, investor's side),
merged statement by statement. When every fund linked to an account has a history and the account has no transfers of
its own, `useHistory` is set: the opening balance becomes the net amount put in and returns (`investmentFlows`) and 80C
use those dated flows instead of one opening amount. Otherwise the import only records a valuation.

Loans and cards keep their rate in `rate_bp` and their EMI / monthly payment in `emi`; loans also have `loan_amount`
and `loan_kind`. What is owed is the account balance. An EMI is stored as two rows: a transfer of the principal into
the loan (id `<id>`) and an "EMI & loans" expense for the interest (id `<id>-i`), so the interest counts as spending and
the balance falls by the principal only. Interest is a month's interest on what was owed on the payment date.

Insurance policies live in `policies` (kind, cover, premium and frequency, a due date, end date, employer flag); the next
premium is found by stepping from the stored due date. The family setting `insuranceChecked` records that the family has
entered all its cover (or has none), so the health score can count missing cover as zero instead of unknown.

Tax details are family settings with the id `tax-<year>-<member>` (one per person per financial year, e.g.
`tax-2026-<id>` for 2026-27); `taxFamilyPayer` is the member who claims joint and family items. Investment accounts
have `tax_saver` (ELSS, tax-saver FD, NSC, SSY count towards 80C; PPF, EPF and NPS always count).

The account an SMS's digits belong to is the family setting `smsAccount:<hash of bank and last digits>` (the account id);
for a private account it is kept in `device_kv` under the same key instead, so it never syncs.

Category rules are family settings with the id `catRule:<hash of kind, type and match>`, one row per rule, holding
`{ type: 'merchant' | 'keyword', match, kind, categoryId, label, learned }`; a rule made from a private account's
transaction is kept in `device_kv` under the same key instead. Payee rules match on the payee key (`merchantKey` in
`domain/categorizer.ts`: its meaningful words), keyword rules on word starts in the payee and SMS/narration text.
Suggestions come from `repos/categorize.ts`, which builds the history model and classifier once per data change
(`Store.version`) and reuses it until the next write.

Subscription decisions ("still using" / "cancelled") are family settings with the id `subReview-<service key>`, one
row per service, so the two phones can decide on different services without overwriting each other.

Phone-only tables:
- `crdt_fields`: the newest value and timestamp of every synced field.
- `sync_peers`: what each partner phone has already seen.
- `device_kv`: device settings such as lock, hide amounts, node id and which member is "me".
- `sms_inbox`: bank SMS read by auto-capture (sender, text, when it arrived, `pending` / `auto` / `added` /
  `dismissed`, the transaction it became). Never synced or backed up; only the transactions are. The id is a hash of
  the text, so an SMS seen live and again in an inbox read is kept once. Resolved rows are deleted after 60 days.

### Bank SMS auto-capture

1. The native module reads the inbox from the last read on (`smsScannedTo` in `device_kv`), keeping only alphanumeric
   senders ("VM-HDFCBK"): messages from phone numbers never reach JavaScript. It reads on app start, each time the app
   comes to the front, and takes new SMS live while the app is open.
2. `repos/sms-inbox.ts` keeps the ones `parseBankMessage` reads as transactions and runs them through the same review
   as pasted text (`previewMessages`). A message without a date of its own gets the day it arrived.
3. With "add automatically" on, every new transaction message is added without a review, with the app's best guess:
   the account remembered or named for its digits, else the only account of its bank and type (never one named for
   another bank), else an account created for its bank and digits ("Axis Bank ··9876", opening balance 0), which later
   messages then match by name. The category is the suggested one, or none. Digits are remembered only for accounts
   the app was sure of, so a guess never sticks. A message that looks like a transaction already entered (same account
   and amount within 3 days) waits for a review, unless the match is another bank SMS with a different UPI/IMPS
   reference (two ₹20 tea payments). Messages from before auto-capture was turned on always wait for a review, so an
   opening balance that already includes them isn't counted twice.
4. When the app is closed, the manifest receiver starts `SmsTaskService`, a React Native `HeadlessJsTaskService`.
   React Native runs the task registered in `src/platform/sms-task.ts` (imported by the entry point, `index.ts`) with
   no screen: it opens the database (`openStore`, shared with the screens if they are running), saves the message
   and posts one "added from bank SMS" notification (counts add up until the app is opened). Android lets an app that
   has just received an SMS start a service. If the service can't start, or auto-add is off, the receiver posts a
   "tap to review" notification instead and the app reads the message from the inbox when it opens. Tapping either
   opens `familymoney://sms`. With "hide amounts" on, notifications don't show the message or amount.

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
   - transactions added from SMS `sms-<hash of bank, last digits, date, amount, direction, reference or message, n-th occurrence>`
   - valuations `val-<account>-<date>`, month-end surplus assignments `gc-<goal>-<period start>`
   - CAS fund links `casFund:<hash of ISIN and folio>`
   - recurring EMIs into a loan `rec-<rule>-<date>` (principal) and `rec-<rule>-<date>-i` (interest)

   Two phones doing the same thing offline therefore converge to one row.
5. **Private accounts** (and their transactions, rules and valuations) are filtered out of sync files. Making one shared re-stamps its
   history so the partner receives it. Shared → private is not allowed, because the partner already has the data.
6. **Forward compatibility.**
   - Fields for columns *and tables* this app version doesn't know are kept in `crdt_fields`. After an app update,
     `Store.upgradeTo(schemaVersion)` rebuilds every row once, so they appear.
   - Each sync file lists the tables the sender's app knows, saved per partner in `sync_peers.tables`. Apps before
     goals/net worth dropped changes to unknown tables but still counted them as seen, so a table a partner hasn't
     reported knowing is sent **in full** until its file lists it. Updating one phone first is therefore safe.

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

- `npm test`: 444 unit tests.
  - Money between members: paid for, sent, paid back, overpaid, joint and untracked accounts, recurring, sync, bank SMS.
  - Money/lakh-crore formatting, salary-cycle periods, budget pace, month-end recurring dates, insights.
  - HLC ordering; two phones converging after concurrent edits in any order; relay through a third phone; private-account
    filtering; malformed-change rejection.
  - Envelope round-trip, wrong passphrase, tampering.
  - Join, sync both ways and restore through the real file format; CSV round-trip and duplicate skipping.
  - Statement import: `.xls` (including a 600-row file with continued shared strings), `.xlsx`, HTML and CSV fixtures; Indian date/amount formats; narration → merchant; duplicate and re-import detection; balance reconciliation.
  - Bank SMS: HDFC, ICICI, SBI, Axis and Kotak debits, credits, card spends, ATM cash, salary by NEFT, refunds and card bill
    payments; OTPs, offers, failed payments, requests, reminders and statements skipped; several messages in one paste.
    Accounts from remembered digits (private ones kept on the phone), duplicates of manual entries, the same message twice,
    and a card bill sent as two messages kept as one transfer.
  - Recurring posting that is idempotent across runs.
  - XIRR (lump sum, monthly SIP, loss, too-short history); goal inflation, needed SIP, status and surplus split; asset
    allocation hints.
  - Investment value from valuation + later transfers, same-day valuations collapsing to one row, net worth summary and
    month-end history, maturities; goal progress from linked accounts, set-aside money and pace; surplus assignment.
  - EMI, amortization, prepayment (tenure vs EMI), avalanche vs snowball vs minimums; SIP/step-up/lump sum, FD, RD,
    PPF, inflation, retirement corpus and FIRE against known figures.
  - EMIs split into interest and principal (manual, auto-posted and "Mark paid", idempotent), financial-year totals,
    correcting the outstanding, the debt summary (cards with and without a rate, EMI-to-income), loan details syncing.
  - Health score thresholds per area, reweighting when an area is unknown, employer-only health cover, card balances;
    its inputs from real data (investments counted as kept, redemptions, emergency-goal investments, this-month
    fallback); next premium date by frequency; cover totals; policies syncing and deleting on the partner.
  - Income tax against known figures: new regime ₹15 lakh salary = ₹97,500, nil up to ₹12.75 lakh, 87A marginal
    relief, surcharge with marginal relief above ₹50 lakh, old-regime slabs by age, HRA, every deduction cap, the
    break-even deductions and what unused limits save; 2026-27 rules and the fallback for a later year.
  - Tax inputs from real data: PPF/tax-saver/NPS contributions with SIPs due by 31 March, premiums by date and person
    (family floaters to the payer, employer cover left out), a joint home loan's interest and principal split with
    EMIs still due, rent, profiles per year carried from last year, the Home nudge (invest vs switch vs set up).
  - Mutual fund CAS (made-up statements in the CAMS / KFintech layout, AES-locked): SIPs with stamp duty, redemptions
    in brackets, IDCW paid and reinvested, scheme names over two lines, units held before the period, wrapped closing
    figures, the summary layout; import creating investments with XIRR from the dated purchases, repeat imports changing
    nothing, value-only updates for funds with their own transfers, several funds in one account, summary then detailed,
    later statements joining the history, private links staying on the phone.
  - Goals and valuations syncing to a partner with private valuations kept home; full resend to an older app; changes
    for unknown tables kept.
- `npm run typecheck`, `npm run lint`.
- The web preview (`npm run web`) was driven with Playwright through the full flow:
  - onboarding, adding expenses, home, activity, budgets, recurring, sync file export, CSV export, dark mode;
  - a second browser **joining with the sync file** (wrong passphrase rejected, right one imports).
  - goals (create from templates, link accounts, set money aside, assign last month's surplus), investments (add,
    update value, history), net worth trend and allocation, in light and dark mode.
  - debt planner (add loans and cards, avalanche/snowball, record an EMI, prepayment simulator) and every calculator,
    in light and dark mode.
  - financial health before and after adding insurance (3 months imported by CSV), term and employer health policies,
    the Home card and the More menu, in light and dark mode.

## Design system

- **Tokens** (`src/ui/tokens.ts`): the dark and light palettes, spacing on a 4pt grid, radii, type scale, springs and durations. Contrast is unit-tested (`tokens.test.ts`). Category colors are user data and are only tinted for display (`categoryTint`), never rewritten.
- **Theme** (`src/ui/theme.ts`): builds Paper's MD3 theme and the navigation theme from the tokens, so Paper widgets and `variant=` text follow the brand. `useTokens()` gives screens the active palette.
- **Kit** (`src/ui/kit/`): the shared primitives. New screens build from these.
  - Press and choose: Pressable (spring and haptic), Button (`contained`, `lime`, `tonal`, `outlined`, `text`; `danger`), IconButton, Chip, SegmentedControl, Toggle, Checkbox, CheckRow, RadioRow.
  - Forms: Field (Paper's outlined TextInput, themed; pass `style={{ backgroundColor: p.raised }}` inside a Sheet), Hint (helper or error line), Section (overline title, card, footnote), Choices (a labelled wrap of chips), ToggleRow, SearchField.
  - Layout and figures: HeroCard (always dark: colors worked out outside it use `dark.*`), Overline, StatGroup and StatTile, ListGroup and ListRow (`inset` for rows without an icon tile), IconTile, Callout, Sheet, AnimatedAmount, AmountPad.
  - Notes: `useToast()` from `src/ui/toast.tsx` on pushed screens.
- **Paper's place**: Paper stays only for TextInput (through Field; the amount entry and onboarding use it directly), Dialog and Portal, themed Text and the theme provider. Buttons, chips, checkboxes, segmented buttons, ripples, snackbars and helper text come from the kit.
- **Press targets**: never put one press target inside another (it nests `<button>`s on the web and confuses screen readers). A row with a tick and an edit action uses two sibling Pressables; a card with its own button is not pressable itself.
- **Charts** (`src/ui/viz/`): SVG + Reanimated columns, area line, segment bar and meters with scrubbing on the UI thread. Income, spending and transfers use teal, coral and violet (never green vs red).
- **Feel**: `haptics.ts` maps semantic haptics (tap, select, key, tick, threshold, success, error) to Android and iOS; `motion.ts` holds the shared easing, springs and entrances. Theme mode and haptics are per-phone settings (`DEVICE.themeMode`, `DEVICE.haptics`), changed in More → Appearance & feel.
