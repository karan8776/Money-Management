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

## Phase 3 (part 1) — Goals & net worth ✅ (built)

- **Goals** (More → Goals, and a card on Home):
  - Templates: emergency fund, house down payment, child's education, car, holiday, retirement, wedding, or your own. Each comes with sensible inflation and return assumptions (education 10% inflation, retirement 11% return...), all editable.
  - The target is entered in today's money and **inflated to the target date**; the app shows the **monthly SIP needed** (rounded to whole rupees), and whether you are **on track, behind, not started, reached, or past the date**, with a plain-language next step.
  - Suggested targets from your own spending: emergency fund = 6 × monthly spending, retirement = 25 years of spending.
  - Progress comes from **linked accounts** (an RD, a SIP's fund, a savings account: their whole value counts) plus **money set aside** on the goal itself.
  - **Recent pace**: transfers into linked accounts and money set aside over the last 3 months, projected to the target date.
  - **Month-end surplus**: last month's income minus spending can be assigned to goals in one tap, split by what each goal needs. Each goal gets one entry per month (`gc-<goal>-<month>`), so two phones assigning the same month don't double-count.
- **Net worth & investments** (More → Net worth, or tap net worth on Home / Accounts):
  - Investment accounts now say what they hold: mutual fund, stocks, FD, RD, PPF, EPF, NPS, gold/SGB, property, other, with an asset class (equity, debt, gold, property), "invested since", maturity date and interest rate.
  - **Valuations**: enter the current value now and then (from your fund app, CAS, passbook). The value includes everything up to that date; SIPs recorded later as transfers are added on top until the next update. Loans and cards count as debts.
  - Invested vs value, gain, and **XIRR** per investment and for the whole portfolio, computed from the real dated transfers.
  - Net worth **trend** by month end, a breakdown (bank & cash, investments, property, cards & loans).
  - **Asset allocation** vs a target mix (default 60/30/10 equity/debt/gold, editable) with a rebalancing hint when a class is more than 5 points off.
  - **Maturing soon** list and a reminder a week before an FD/RD/bond matures.
- Not built yet: CAMS/KFintech CAS import, insurance maturity reminders, the optional AMFI NAV refresh.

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

## Phase 3 (part 2) — Debt planner & calculators ✅ (built)

- **Debt planner** (More → Debt planner; tapping a loan in Accounts opens it):
  - Loans now carry a kind (home, car, two-wheeler, personal, education, gold, business, gadget EMI), interest rate, EMI and the amount borrowed. Credit cards can carry a rate and a usual monthly payment.
  - What you owe, monthly EMIs, interest still to pay, the **debt-free date**, and **EMIs as a share of income** (comfortable up to 30%, stretched above 45%).
  - **EMIs are split into interest and principal**: interest is an "EMI & loans" expense, the principal is a transfer that lowers what you owe. "Record an EMI" on the loan's page does it, and so does a recurring transfer into the loan (auto-posted or "Mark paid"), from either phone without duplicates.
  - Per loan: payoff date, principal vs interest left, a balance-over-time chart, payment history, principal and interest paid **this financial year** with the 24(b)/80C/80E note for home and education loans, and "match the lender's statement" to correct what you owe.
  - **Prepayment simulator**: a lump sum and/or extra every month; "finish sooner" (same EMI) or "lower EMI" (same end date); interest saved and months cut.
  - **Avalanche vs snowball**: with an extra amount a month, the debt-free date, total interest and payoff order for each, against paying only the EMIs. Freed EMIs roll over to the next debt.
  - Cards without a rate are treated as paid in full (no interest) and shown apart.
- **Calculators** (More → Calculators), with the conventions Indian banks and funds use:
  - SIP and step-up SIP (monthly compounding), lump sum, with a yearly chart and table and the value in today's money.
  - FD (quarterly compounding by default, monthly/quarterly payout), RD (each instalment compounded quarterly), PPF (yearly, ₹500–₹1.5 lakh, 15/20/25 years).
  - Loan EMI with total interest and the yearly repayment schedule.
  - FIRE number (withdrawal rate 3–4%) and the age you reach it; retirement corpus with the monthly SIP needed; inflation (future cost and today's value). Spending and investments are prefilled from your own data unless amounts are hidden.

## Phase 3 (part 3a) — Financial health & insurance ✅ (built)

- **Financial health score** (More → Financial health, and a card on Home): one score out of 100, banded Excellent (80+), Good (60+), Needs work (40+) or At risk.
  - Five areas, each scored 0–100 and weighted: **savings rate** 25% (full marks at 30%, 80 at 20%), **emergency fund** 20% (6 months of spending), **loans & EMIs** 20% (EMIs under 30% of income; a card balance carrying interest caps it at 60), **insurance** 20% (life cover 60%, health cover 40%), **investing** 15% (full marks at 20% of income).
  - Uses the last 3 complete months (this month so far for a new family) and today's balances. Money put into investments (transfers into investment accounts, "Investments" spending) counts as kept, not spent; redemptions subtract.
  - Emergency money is bank, cash and wallets plus investments linked to an emergency-fund goal. Home's emergency-fund insight now uses the same figures.
  - An area without enough data is shown as "not scored" and the others are reweighted; at least two areas are needed for a score.
  - Every area explains its figure and gives a next step; the biggest weighted gap is shown as "Your next step", with a link to the screen that fixes it (Budgets, Goals, Debt planner, Insurance, Investments). Amounts in the advice respect "hide amounts".
- **Insurance** (More → Insurance):
  - Policies: term, health, endowment / LIC / ULIP, personal accident, vehicle, home, other; insurer, who is covered, cover, premium and frequency, next due date, end date, employer group cover. Synced to the partner.
  - Life cover (term + life) against **10× yearly income plus loans owed**; health cover against **₹5 lakh a person, ₹10 lakh at least**. Ended policies are listed apart.
  - Warnings: all health cover from an employer (scored at most 60), endowment-type plans whose cover is under 10× the yearly premium, a member with no term cover.
  - A reminder a week before each premium or renewal is due.
  - "We don't have any insurance" lets the score count no cover instead of leaving insurance unscored.

## Phase 3 (part 3) — Insights & growth

- **Insights feed** ✅ (built; More → Insights, or "All" next to Insights on Home):
  - Patterns use **everyday spending** over the last 90 days: rent, EMIs, bills, fees, insurance, family support,
    investments, auto-posted recurring items and single spends of ₹10,000 or more are left out.
  - **Weekend vs weekday**: average spend per calendar day for each day of the week, flagged when weekends cost 1.4× a
    weekday and ₹1,500+ a month extra, with the categories behind it and what halving the gap saves.
  - **Merchant concentration**: the top five places by share of everyday spending; one taking 15%+ (₹2,000+ a month) or
    three taking 45%+ is pointed out.
  - **Lifestyle creep**: average income and spending, last three complete months vs the three before. A raise (5%+ and
    ₹2,000+) whose spending rose by half or more of it is flagged with how much more to save to keep half the raise; a
    raise that was saved is praised; spending up 10%+ without a raise is flagged with the categories that grew.
  - **Subscriptions** (More → Insights → Subscriptions): found from the Subscriptions category, recurring bills and
    well-known services in narrations (Netflix, Prime, Hotstar, Spotify, YouTube, iCloud...). Cadence from the payment
    gaps (or the rule), cost a month and a year, price rises, and services no longer charged. "Still using" silences one
    for 6 months; "Cancelled it" hides it and stops its recurring bill, and a charge after that is flagged for a refund.
    Decisions sync (one family setting per service, `subReview-<key>`).
  - **Month in review**: last month's income, spending and savings rate against the month before, the biggest spend,
    categories well above or below usual, budgets kept, the most frequent merchant, and **three actions** ranked from
    the rules above (overspending, budgets broken, last month's surplus to assign, a budget for a spiking category,
    subscriptions to check, saving more of a raise, the savings rate, weekends, a dominant merchant...). Each links to
    the screen that does it. Home shows a "review is ready" card for the first 10 days of a month until it is opened.
  - Insights now link to the screen that acts on them, and respect "hide amounts".
- **Cash-flow forecast** ✅ (built; More → Cash-flow forecast, and a card on Home):
  - Follows **cash after card dues**: bank, cash and wallets less what is owed on cards. Paying a card bill or
    withdrawing cash moves money inside it and changes nothing; salary, bills, EMIs and SIPs cross its edge.
  - Runs to the last day of your month (the salary-day month when it doesn't start on the 1st).
  - Counts each **recurring item on its date** (salary, rent, EMIs, SIPs, OTT...), future-dated entries you have already
    made, and remind-only bills that are overdue (as due today, until "Mark paid").
  - **Usual spending**: your day-to-day average over the last 90 days, from those accounts, without recurring items and
    without one-off spends of ₹10,000 or more (rent, fees and EMIs paid by hand stay in, spread over the days). What
    you've spent today comes out of today's share.
  - Shows the **expected balance on the last day**, the **lowest point** and a day-by-day chart, with "how it adds up".
  - **Safe to spend today**: the most you can spend each day so the money never runs out before income arrives and the
    month ends with what you want to keep, less what you've spent today. "Keep at least" is **what the month started
    with** (so spending comes from this month's income, not savings) or a fixed amount; synced. In the first month,
    when the starting amount isn't known, it asks for an amount. With a monthly budget, the figure also stays within
    it, counting the bills still to come.
  - Warns when money may **run short** before the next income, or the month will end below the amount to keep.
  - Rent, fees or EMIs paid by hand without a recurring bill are pointed out, with a button that opens a prefilled bill.
- **Financial health score** ✅ (built, see below).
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
