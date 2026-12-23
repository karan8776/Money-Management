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
| No bank feeds or live prices | Bank statements (PDF, Excel or CSV) can be imported, and bank/UPI SMS are read automatically on Android. Investment values are entered, or imported from a mutual fund CAS. An optional NAV refresh (Phase 3) stays **off by default**. |
| No cloud AI by default | Insights are deterministic rules computed on the phone. The one exception is opt-in: the AI assistant can read an unusual statement's column layout with your own key (free Gemini / OpenRouter models work), after showing you the masked sample. On-device AI is optional, for phones that support it (Phase 4). |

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
  - Who it was **for**: the household, or one member ("personal" = the member who paid).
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
- **Between you** (More, and a card on Home while something is owed):
  - Records expenses paid for another member, money sent to them and money they send back, once or as a recurring item.
  - Only payments marked **to be paid back** make up the balance, so household money and gifts aren't debts. A transfer
    to someone who is owed money is marked as paying it back by itself, also from bank SMS and statements.
  - **Settle up** fills in the transfer for the amount due. The app records payments; it doesn't make them.
  - An account "for sending money to them" (offered when adding a member) isn't tracked: it is left out of net worth, the
    forecast and the health score, and bank messages are never taken to be about it.
  - Choose their account once in the SMS review, for money out and for money in; later messages from them are filled in.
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
  - Reads net-banking downloads as CSV/TSV, Excel `.xlsx`, old Excel `.xls`, the HTML tables some banks save as `.xls`, and **PDF statements**.
  - **PDF statements** (`src/import/pdf/`): a small PDF reader written for the app (no native code, works offline and on the web preview). It reads the text with its position on each page, then rebuilds the table: the columns come from where the transaction lines' words sit on all pages together (so empty withdrawal/deposit cells keep their place), narrations and dates that wrap onto more lines are joined back into their row, headings split over two lines are joined, and page headers, footers and summaries stay separate rows. Password-protected e-statements open with the password (RC4 and AES-128/256; tried as the user or the owner password, never saved). Embedded and standard fonts, compressed files and object streams are handled; diagonal watermarks are ignored. Scanned (image-only) PDFs have no text and are refused with a hint. The rebuilt table then goes through the same detection, balance check and optional AI assistant as Excel and CSV.
  - Finds the header row below the bank's preamble and guesses the columns (date, narration, withdrawal/deposit or one amount with Dr/Cr, balance, reference) and the date format; you can change any of them.
  - **Smart detection** (`src/import/detect.ts`): works from the cell values, not just column names, so odd or translated headings, files without headings and decimal commas (`15.000,00`) read correctly. It tries each way the number columns could fit (one signed amount, withdrawal + deposit, which is the balance, which sign is money out) and keeps the one whose amounts add up to the running balance. The screen says how sure it is ("Balances add up on 100% of rows").
  - **AI assistant (optional)** (More → AI assistant, `src/ai/`): for files the phone is unsure about, an AI model suggests the column layout. Any provider and model: Google Gemini (free tier), OpenRouter (`:free` models), Groq, Anthropic Claude, OpenAI, or any OpenAI-compatible API (Mistral, DeepSeek, self-hosted Ollama over https). Keys stay in the phone's keystore, one per provider. Only a masked sample is sent (names and address lines blanked; account, card, reference numbers, UPI ids and emails hidden; at most 15 transactions), shown to you first; only the layout comes back and is checked against the balance, with Undo.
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
- **Mutual fund CAS import** ✅ (built; More → Import mutual funds, or from Net worth):
  - Reads the Consolidated Account Statement that CAMS or KFintech emails (every fund house, both RTAs), detailed or
    summary, and opens it with the password chosen when asking for it. Read on the phone; nothing is uploaded.
  - Each fund and folio goes to an investment: the one it was linked to before, one whose name matches, a new one
    (mutual fund, asset class from the scheme name: liquid/debt/gilt… are debt, gold is gold; ELSS marked tax saver),
    or is skipped. Several funds can share one investment. Fully redeemed funds are skipped unless already linked.
  - Its **value** is the market value on the statement date. A **detailed** statement also brings every purchase,
    SIP, stamp duty, redemption and IDCW payout, so the invested amount and **XIRR use the real dates** (reinvested
    IDCW and bonus units move no money). A summary gives values, and the cost of the units held for a new investment.
  - An investment whose SIPs are recorded as transfers from the bank only gets its **value** updated, so nothing is
    counted twice. The review shows what changes for each investment before anything is saved.
  - Import a new CAS now and then: funds are recognized, and a statement covering only the last few months joins onto
    the history of earlier ones. Units held before a statement's start date count at their value on that day until a
    statement "since inception" is imported.
  - ELSS purchases from a CAS count towards 80C in the tax helper. Links sync to the partner; a private
    investment's stay on the phone.
- Not built yet: insurance maturity reminders, the optional AMFI NAV refresh.

## Phase 2 — Automation (Android)

- **Add from SMS** ✅ (built; More → Add from SMS, or "Paste a bank SMS instead" on Add):
  - Paste one or many bank, card or UPI messages (a blank line between them). Each becomes a transaction to review; nothing
    is added until you confirm.
  - Reads the amount, money in or out, date, payee (from "To SWIGGY", "at AMAZON", "; SWIGGY credited", a UPI id, or a
    narration like `UPI/P2M/…/SWIGGY` or `NEFT Cr-…-ACME TECHNOLOGIES-SALARY`), the account or card's last digits, the
    UPI/IMPS reference and the balance after it. Tested on HDFC, ICICI, SBI, Axis and Kotak formats, with or without "Rs".
  - **Skips** OTPs, offers, failed or declined payments, collect requests, "will be debited" notices, bill and EMI reminders
    and card statements, and says why. A real debit that warns "never share your OTP" is kept, and so is a reversal of a
    failed payment.
  - **Account from the digits**: the account chosen for "HDFC ··1234" is remembered (and synced; a private account's stays
    on this phone). Until then the app uses an account with those digits in its name, or the only account of that bank and
    type, and marks it "guessed".
  - Category from your own history, then from common merchants. ATM cash becomes a transfer to Cash, a card bill paid from
    the bank a transfer to the card; when the bank's "debited" and the card's "payment received" are pasted together, only
    one transfer is kept.
  - **Duplicates**: the same message added again is recognized (id from its content, on either phone); a transaction
    already entered by hand, by a recurring rule or from a statement (same account and amount, within 3 days) is unticked.
    A statement imported later recognizes SMS entries the same way.
  - **Open with a link**: `familymoney://import/text?text=<message>` opens the review with the text filled in, so an
    automation app (Android) or a Shortcut (iPhone) can pass messages on. You still confirm each one.
- **Bank / UPI / card SMS auto-capture** ✅ (built; More → Bank SMS auto-capture, Android app only):
  - A local Kotlin Expo module (`modules/sms-inbox`) reads new SMS and, when turning it on, optionally the last 30 days or
    6 months. Only bank senders (alphanumeric ids like VM-HDFCBK) are read; messages from people never are.
  - **Every new transaction is added by itself** as soon as the SMS arrives, **even with the app closed** (a headless
    background task), with the best-guess account and category; an account is created for card or account digits
    never seen before. Only possible duplicates wait in a **review list**. Older messages read at setup always wait
    for a review. Can be switched to "review everything".
  - An "added from bank SMS" notification when one is saved while the app is closed (the text is hidden when "hide
    amounts" is on); a note in the app when one arrives while it is open; a "to review" card on Home.
  - Everything stays on the phone: SMS text is kept only in a phone-only table, never synced or backed up.
- **Smarter categorization** ✅ (built; More → Category rules):
  - A category is suggested from, in order: **your rules**, **what you chose for that payee before** (recent choices
    count most, so two corrections in a row change it but a one-off doesn't), **payees with similar names** (a small
    naive Bayes classifier over the words of payee names, trained on your own transactions on the phone), then
    well-known Indian merchants. Used by Add, statement import, Add from SMS and SMS auto-capture.
  - Payees are matched however the bank writes them: `SWIGGY8@YBL`, `Swiggy BLR` and `Swiggy` are the same payee
    (company suffixes, UPI handles and city codes are ignored), while `Swiggy Instamart` stays separate.
  - **Rules from your corrections**: changing a suggested category while reviewing an SMS or a statement makes a rule
    for that payee. After editing a transaction's category, the app offers "Use Food delivery for Swiggy from now on"
    and "Also change 12 other Swiggy transactions from Dining out".
  - **Keyword rules** added by hand ("contains *petrol pump*" → Fuel), with "also change N past transactions".
  - **Fill in missing categories**: transactions without a category, grouped by payee, with a suggestion for each;
    sure ones are ticked, guesses are not.
  - SMS auto-capture adds a message by itself only when its category is certain (a rule, a clear history, a well-known
    merchant), never on a guess from similar payees.
  - Rules sync to the partner's phone; one made from a private account's transaction stays on this phone.
- **One-tap Wi-Fi sync**: pair once by QR code, then the phones exchange the same encrypted change sets directly over home Wi-Fi.
- **Recurring payment detection** ✅ (built; More → Recurring & bills → "Found in your payments", and an insight):
  "You pay ₹649 to Netflix every month. Track it?"
  - Looks at the last ~14 months of transactions not already made by a recurring rule (`src/domain/recurring-detect.ts`).
    Payments are grouped by payee however the bank spells it (`NETFLIX.COM` = Netflix, reference numbers ignored), by
    category when there is no merchant (a salary credit), and by the fund or loan for transfers (SIPs, RDs, EMIs).
    Payments on the same day are added up (rent split into two UPI transfers).
  - **Cadence** from the gaps: weekly, every 2 weeks, monthly (25–36 days apart, so a salary on the last working day
    fits), quarterly, every 6 months or yearly. One skipped month in five is allowed. At least 3 payments (4 weekly; 2
    for 6-monthly and yearly, at the same price). Stops being suggested once it is about 1.5 periods overdue.
  - **Amount**: *steady* (the same every time, or one price change, shown as "Changed from ₹499") is recorded
    automatically; *variable* (electricity, within ±50% of the usual) becomes a reminder at the usual amount, so the
    real figure is entered. A plan hidden among other payments to the same place is found by its price (a ₹299 Airtel
    pack among other Airtel payments, Amazon Prime among orders).
  - Groceries, fuel, cabs, food delivery, dining, shopping, travel and gifts are habits, not bills, and are skipped
    (known subscriptions like Swiggy One still count); so are interest, dividends, cashback and refunds, and transfers
    other than into investments and loans. Payees an existing rule covers (same payee, same transfer account, or same
    category at ±30% of the amount, active or paused) are not suggested again.
  - **Track it** makes the rule in one tap (next date, day of month and frequency from the payments) and **links the past
    payments** to it, so the cash-flow forecast no longer counts them as day-to-day spending on top of the bill. Tapping
    the card opens the rule form filled in, to check first. **Not regular** hides the payee, with Undo; synced as
    `recurringDismiss-<payee>`, or kept on the phone when the payments are in a private account.
  - The Insights feed (and Home, when it ranks high enough) says how many regular payments aren't set up as bills.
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

## Phase 3 (part 3) — Insights, cash flow & tax ✅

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
- **Tax helper** ✅ (built; More → Tax helper, and a card on Home from December to March):
  - **Old vs new regime** for each person: the tax under both for the whole year, which costs less and by how much,
    with the full working (income, each deduction, taxable income, slab by slab, 87A rebate with marginal relief,
    surcharge with marginal relief, 4% cess, rounded to ₹10 as the Act does). Under 60, 60–79 and 80+ slabs.
  - Rules live in a **per-year data file** (`src/domain/tax-rules.ts`): 2025-26, and tax year 2026-27 under the
    Income-tax Act, 2025 (same slabs and limits; sections renumbered, e.g. 80C → 123; the Income-tax Rules, 2026 add
    Bengaluru, Hyderabad, Pune and Ahmedabad to the 50% HRA cities). A later year without rules uses the latest ones and
    says so.
  - **Found in your records** for the year, paid so far plus still due by 31 March (recurring SIPs and rent, premiums,
    EMIs):
    - 80C: contributions to EPF, PPF and investments marked **tax saver** (ELSS, 5-year FD, NSC, SSY: a new switch on
      the investment), term/life premiums, home-loan principal; NPS (80CCD(1B), anything above ₹50k joins 80C);
    - 80D: health premiums (employer group cover left out); 24(b) and 80E: home and education loan interest;
    - rent paid (Rent category and recurring rent) for HRA.
    Your own accounts and policies count for you; joint and family items for the person chosen to claim them; joint
    home and education loans are split equally. Any figure can be replaced by a typed amount (e.g. EPF from the payslip).
  - **Your details** (synced, one per person per year; next year starts from last year's): gross salary (with your
    take-home × 12 as a hint), basic, HRA, metro, professional tax, employer NPS (80CCD(2), both regimes), interest and
    other income (80TTA/80TTB), rent received (30% for repairs), other 80C (tuition fees...), parents' health cover,
    check-ups, donations, tax already paid (TDS, advance tax) and the regime your employer uses.
  - **Save tax by 31 March**: each unused limit (80C, NPS, 80D) with what investing it saves under the old regime,
    and whether that makes the old regime the cheaper one; otherwise "no need to invest just for tax", with the
    deductions the old regime would need to break even.
  - Tax still to pay or the refund, against TDS and advance tax; a warning when the employer's regime costs more
    ("you can still pick the other one when you file"). Last year can be opened too, for filing by July.
  - Home (December to March): the unused limit worth the most, a regime switch, or "old or new?" until set up; a
    reminder on 1 March when investing would still save tax.
- Optional, **off by default**: refresh mutual fund NAVs from AMFI's public file (the only network call the app would ever make).

## Phase 4 — iPhone & intelligence

- **iPhone app** from the same codebase. Putting it on an iPhone long-term needs the Apple Developer Program (~$99/yr; TestFlight). iOS cannot read SMS, so automation uses a Shortcuts automation ("message from bank contains *debited*") that opens the "Add from SMS" link (built) with the message.
- **Ask your money** in plain language ("How much on Swiggy in October?") using on-device models where the phone supports them (Gemini Nano on Android, Apple's on-device models on iOS). Answers are computed by the app's own database queries.
- **Voice entry**: "Spent 450 on petrol".

## Risks & notes

- **Keep the APK signing key safe.** An update must be signed with the same key, or Android refuses to install it; uninstalling to get around that deletes the app's data. Builds made with EAS keep the key for you.
- **SMS permission:** Google Play Protect in India can block apps that request SMS permissions when they are installed from a browser, WhatsApp or a file manager. Install those builds over USB (`adb install`) or through Android developer verification.
- **Data safety is your job in a local-first app.** Back up regularly to somewhere other than the phone.
- Insights and calculators are general education, **not** SEBI-registered investment advice. Return assumptions (default 12%) are editable.
