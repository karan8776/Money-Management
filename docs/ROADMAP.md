# Family Money: product roadmap

A private money manager for a couple/family in India. It tracks spending together, shows where money goes, cuts waste,
and helps savings grow. It runs **entirely on the phones**: no server, no account, no cloud.

## Is a fully offline app a good idea?

**Yes.** For a personal family app, local-first is the right choice:

| Benefit | Why it matters |
|---|---|
| Privacy | Financial data never sits on someone else's server. |
| Speed | Every screen reads from the phone's own database. |
| Cost & upkeep | Nothing to host, pay for, patch or keep running. |
| Works anywhere | No signal needed in a shop, metro or on a flight. |

Offline has four weaknesses. Here is how the app handles each:

| Trade-off | How it is handled |
|---|---|
| Two phones must agree | Every change is recorded per field with a hybrid clock and merged without conflicts (see [ARCHITECTURE.md](ARCHITECTURE.md)). Each phone is also a live copy of the other. |
| Lost/broken phone = lost data | Encrypted backup file (save to Drive/email/computer), a "last backup" warning on Home, and a weekly automatic backup inside the app. |
| No bank feeds or live prices | Bank statements (Excel/CSV) can be imported today; Phase 2 adds reading bank/UPI SMS on Android. Investment values are entered or imported. An optional NAV refresh (Phase 3) stays **off by default**. |
| No cloud AI | Insights are deterministic rules computed on the phone. On-device AI is optional, for phones that support it (Phase 4). |

## Phase 1 — MVP ✅ (built)

- **Onboarding**:
  - Create a family: your name, partner's name, month start day (e.g. salary on the 25th), accounts with opening balances, and a family passphrase.
  - **Join** your partner's family, or **restore** a backup, from a file.
- **Quick add** (about 5 seconds):
  - Large amount field.
  - Expense / income / transfer.
  - Recently used categories first.
  - Merchant autocomplete.
  - **Category auto-suggested from the merchant**, learned from your own history.
  - Remembers the last account.
  - "Paid by" (you or your wife).
  - Household or personal.
  - Quick date picks.
  - "Save & add more".
- **Activity**:
  - Transactions grouped by day, with day totals.
  - Search by shop, app or note.
  - Filters: type, member, category, account, month or all time.
  - Edit, delete, and duplicate for today.
- **Accounts**:
  - Bank, cash, credit card, UPI wallet, investment, loan.
  - Running balances and card dues; credit-card bill payments are entered as transfers.
  - Net worth.
  - **Private accounts** that never leave your phone.
- **Budgets**:
  - A monthly total plus per-category limits.
  - Pace detection: on track / spending too fast / over, a marker showing how much of the month has passed, a daily allowance, and a month-end projection.
  - Suggested limits from your own average.
  - **50/30/20** check across needs, wants and savings.
  - A list of "spending without a budget".
- **Recurring & bills**:
  - Rent, EMI, SIP, salary, maid, OTT, school fees: auto-recorded on the due date (never twice, even with two phones), or reminder-only with "Mark paid".
  - Local notifications before items are due.
  - Fixed monthly costs vs regular monthly income.
- **Home dashboard**:
  - Spent, income, saved, savings rate.
  - Category donut with ranked bars (tap to drill down).
  - 6-month income vs spending trend.
  - Upcoming bills, "who spent", accounts and net worth.
  - Earlier months.
- **Insights** (on-device rules):
  - Spending pace vs your usual month.
  - Categories well above their own 3-month average.
  - Savings-rate guidance.
  - Frequent small spends, with the 10-year SIP value of cutting them in half.
  - Emergency-fund coverage in months of expenses.
  - Budgets over the limit or running fast, with per-day targets.
  - Uncategorized items.
- **Family sync by file**: an encrypted `.fmsync` file shared over WhatsApp, Nearby Share or email. It carries only what the partner hasn't seen; edits merge field by field.
- **Bank statement import** ✅ (More → Import bank statement):
  - Reads net-banking downloads as CSV/TSV, Excel `.xlsx`, old Excel `.xls`, and the HTML tables some banks save as `.xls`. PDFs are not supported.
  - Finds the header row below the bank's preamble and guesses the columns (date, narration, withdrawal/deposit or one amount with Dr/Cr, balance, reference) and the date format; you can change any of them.
  - The column layout is **saved per bank** (and synced), so the next statement imports in one tap.
  - Turns narrations like `UPI-SWIGGY-SWIGGY8@YBL-…` into a merchant ("Swiggy") and suggests a category from your own history, then from common Indian merchants.
  - ATM withdrawals become transfers to Cash, credit-card bill payments become transfers to the card.
  - **Duplicates**: rows you already entered (same account and amount, within 3 days) are unticked; rows imported before are skipped, even from an overlapping statement or on the partner's phone.
  - A review list to untick rows or change kind, category and merchant (applied to every row from that merchant).
  - Checks the statement's closing balance against the app and offers to fix the starting balance.
- **Backup & export**:
  - Encrypted `.fmbackup` (everything, including private accounts), merge-restore that never deletes anything, weekly automatic backup.
  - **CSV export** for Excel/Sheets and **CSV import** with duplicate detection.
- **Security**:
  - SQLCipher-encrypted database (key in the Android Keystore).
  - Fingerprint/PIN app lock, re-locking after 1 minute in the background.
  - "Hide amounts" privacy mode.
  - No analytics; Android cloud auto-backup disabled.
- Light and dark theme, Indian number format (₹1,23,456 · ₹1.2L · ₹3.4Cr).

## Phase 2 — Automation (Android)

- **Bank / UPI / card SMS auto-capture**:
  - A small Kotlin Expo module listens for new SMS and does a one-time scan of the last 6 months.
  - Parsers for HDFC, ICICI, SBI, Axis, Kotak, IDFC and other major banks, plus a generic "debited/credited … Rs … to VPA" fallback.
  - Duplicates removed by UPI reference / bank ref no.
  - A **"review detected transactions"** inbox; high-confidence items can be auto-accepted.
- **Smarter categorization**: merchant/VPA → category rules created automatically from your corrections, plus a small on-device classifier (naive Bayes on merchant tokens).
- **One-tap Wi-Fi sync**: pair once by QR code, then the phones exchange the same encrypted change sets directly over home Wi-Fi.
- **Subscription & recurring detection**: "You pay ₹649 to Netflix every month. Track it?"
- **Home-screen widget**: month's spend and a quick-add button.
- **Receipt scan**: on-device ML Kit text recognition fills in the amount and merchant.

## Phase 3 — Insights & growth

- **Insights feed**:
  - Weekend vs weekday spending.
  - Merchant concentration.
  - Lifestyle creep (spending rising with income).
  - Unused subscriptions.
  - Month-in-review with three concrete actions.
- **Cash-flow forecast**: expected month-end balance from recurring items and your average daily spend, plus a "safe to spend today" figure.
- **Goals**:
  - Emergency fund (6 months), house down payment, child's education, car, travel, retirement.
  - The monthly SIP each needs, inflation-adjusted, with progress tracking.
  - Surplus at month end can be assigned to goals.
- **Net worth & investments**:
  - Mutual funds, stocks, FD/RD, PPF, EPF, NPS, gold/SGB, real estate, loans.
  - CAMS/KFintech CAS statement import (parsed on the phone).
  - XIRR returns.
  - Asset allocation vs a target, with rebalancing hints.
  - FD/insurance maturity reminders.
- **Debt planner**: EMI tracking, prepayment simulator (interest saved, tenure cut), avalanche vs snowball payoff.
- **Calculators**: SIP, step-up SIP, lumpsum, FD/RD, PPF, EMI, FIRE number, retirement corpus, inflation.
- **Financial health score**: savings rate, emergency months, debt-to-income, insurance adequacy (term cover ~10–15× income, family health cover), investment rate.
- **Tax helper**: 80C/80D tracker (ELSS, PPF, EPF, LIC, health insurance) and an old vs new regime comparison. Rules live in a per-financial-year data file so they can be updated.
- Optional, **off by default**: refresh mutual fund NAVs from AMFI's public file (the only network call the app would ever make).

## Phase 4 — iPhone & intelligence

- **iPhone app** from the same codebase. Putting it on an iPhone long-term needs the Apple Developer Program (~$99/yr; TestFlight). iOS cannot read SMS, so automation uses a Shortcuts automation ("message from bank contains *debited*") → the app's "Add from text" action.
- **Ask your money** in plain language ("How much on Swiggy in October?") using on-device models where the phone supports them (Gemini Nano on Android, Apple's on-device models on iOS). Answers are computed by the app's own database queries.
- **Voice entry**: "Spent 450 on petrol".

## Risks & notes

- **Keep the APK signing key safe.** An update must be signed with the same key, or Android refuses to install it; uninstalling to get around that deletes the app's data. Builds made with EAS keep the key for you.
- **SMS permission (Phase 2):** Google Play Protect in India can block apps that request SMS permissions when they are installed from a browser, WhatsApp or a file manager. Install those builds over USB (`adb install`) or through Android developer verification.
- **Data safety is your job in a local-first app.** Back up regularly to somewhere other than the phone.
- Insights and calculators are general education, **not** SEBI-registered investment advice. Return assumptions (default 12%) are editable.
