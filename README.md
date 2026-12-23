# Family Money

A private, offline money manager for a family, built for India (₹, UPI, SIPs). Track spending together on two phones,
see where the money goes, stick to budgets, and get on-device suggestions to save and invest more.

- **No server, no account, no cloud.** Data lives encrypted on your phones.
- **Two phones, one family.** Share an encrypted sync file (WhatsApp / Nearby Share) and edits merge automatically.
- **Between you.** What you pay for your partner, send them and get back, with who owes whom now. Money sent isn't
  counted as spending, and money returned isn't counted as income.
- **Goals & net worth.** Inflation-adjusted goals with the monthly SIP each needs, investments with XIRR returns, net
  worth over time and asset allocation.
- **Debt planner & calculators.** Payoff dates, EMIs split into interest and principal, prepayment savings, avalanche
  vs snowball; SIP, FD, RD, PPF, EMI, FIRE, retirement and inflation calculators.
- **Financial health score.** One 0–100 score from savings rate, emergency fund, EMIs, insurance cover and investing,
  with the next step to take; term and health policies with "is it enough?" and premium reminders.
- **Cash-flow forecast.** Your expected balance on the last day of the month from salary, bills, EMIs, SIPs and your
  usual spending, a warning before money runs short, and how much is safe to spend today.
- **Tax helper.** Old vs new regime for each of you, with 80C, 80D, NPS, home-loan and rent figures taken from your
  records, what's still worth investing before 31 March, and tax still to pay against TDS.
- **Insights feed.** A month-in-review with three things to do, weekend vs weekday spending, the shops that take the
  most, raises that get spent (lifestyle creep), and subscriptions to keep or cancel.
- **Bank SMS auto-capture (Android).** Bank, card and UPI SMS are read as they arrive (and, if you want, the last 30
  days or 6 months). Clear ones are added by themselves; unsure ones wait in a short review list, with a notification
  when the app is closed. Only bank senders are read, and messages never leave the phone unless you choose **Fix with AI**:
  the AI assistant then suggests the payee, account, category and transfers for the unsure ones (masked numbers, hidden
  balances, shown before sending), and you still check each one before it is added.
- **Finds your regular payments.** Rent, salary, SIPs, EMIs, electricity and subscriptions already in your transactions
  are spotted from how often and how much you pay: "You pay ₹649 to Netflix every month. Track it?" One tap makes it a
  recurring bill (fixed amounts recorded on the day, varying ones as a reminder).
- **Smarter categories.** Learns from your own choices: rules from your corrections, recent choices for a payee,
  payees with similar names, then well-known Indian merchants. Fills in missing categories in one go.
- **Add from SMS.** Paste bank, card or UPI messages and they become transactions after a quick check: amount, payee,
  account (from its last digits), category and date filled in, OTPs and offers skipped, duplicates caught.
- **Statements in any format.** PDF (password-protected e-statements too), Excel or CSV from any bank: title and account lines are skipped, columns are worked out from
  their values (any names, any language, no headings at all, decimal commas), and the result is checked against the running
  balance. For unusual files, an optional **AI assistant** reads the column layout: Google Gemini (free tier), OpenRouter free
  models, Groq, Claude, OpenAI or any OpenAI-compatible service, with any model you choose. It is off until you add a key, and
  you see the masked sample (no names, account, card or reference numbers) before anything is sent; transactions are still
  read on the phone.
- **Backups & export.** Encrypted backup file, CSV export/import for Excel or Google Sheets.

See **[docs/ROADMAP.md](docs/ROADMAP.md)** for the feature list and plan, and
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for how sync and encryption work.

## Install on your Android phones

The app is not on the Play Store; you build an APK once and install it on both phones.

### Option A: Expo cloud build (no Android Studio needed)

1. Install Node.js 20+ and create a free account at expo.dev.
2. In this folder:
   ```bash
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest build -p android --profile preview
   ```
   The first build asks to create a signing key; let EAS manage it, so future updates install over the old app.
3. Open the link EAS prints on each phone, download the APK and install it. Android asks once to allow installs from
   that app.

### Option B: Build locally

Install Android Studio (with an SDK), connect the phone with USB debugging on, then:

```bash
npm install
npx expo run:android --variant release
```

SMS auto-capture asks for the SMS permission. Google Play Protect can block an APK that asks for SMS access when it is
installed from a browser, WhatsApp or a file manager; if that happens, choose "More details → Install anyway", or
install over USB with `adb install app.apk`. It does not work in Expo Go.

### Updating later

Build again the same way and install the new APK over the old one; data is kept. Use the **same signing key** every
time: an APK signed with a different key will not install over the old one, and uninstalling deletes the app's data.
Make a backup first anyway: More → Backup & export.

Fixes that change only the app's JavaScript (not its native code or version) can be sent without a new build:
`npx eas-cli@latest update --channel preview` (or `production`). Installed apps of the same version pick it up the
next time they start. Change the version in `app.json` whenever a build changes native code, so an update is only
ever sent to builds it works with.

## First run

1. **Phone 1:** "Start a new family". Enter both names, the day your month starts (e.g. salary day), your accounts, and
   a **family passphrase**. Write the passphrase down.
2. **Phone 2:** More → Family sync → **Send sync file** on phone 1, share it to phone 2. On phone 2 choose
   **"Join partner / restore backup"**, pick the file, enter the passphrase, and choose who you are.
3. From then on, either phone can send a sync file whenever you want to catch up. Only new changes are sent.

## Develop

```bash
npm install
npm test            # unit tests (domain, sync, data layer)
npm run typecheck
npm run lint
npm run web         # browser preview for quick UI work (data stays in the browser)
npm run db:generate # after changing src/db/schema.ts, creates a migration in drizzle/
```

The web preview needs cross-origin isolation for SQLite's WebAssembly build. If your browser shows "Could not open your
data", serve with the headers `Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: credentialless`. Phones don't need this.

Insights are general guidance, not professional financial advice.
