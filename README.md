# Trajectoryhub_main

**Trajectory Hub** maps where every dollar goes. You add your income accounts, loans and bills, connect them with flows, and see the result as an interactive network graph. It works on desktop and mobile.

## Sign-in

- Every page needs you to sign in first, at `/login`. You sign in with a **username and the 6-digit code from Google Authenticator** (or any authenticator app: Microsoft Authenticator, 1Password, Authy…). There's no password; the code changes every 30 seconds.
- **First time:** open http://localhost:8642 **on the Mac running the server** (setup is refused from other devices, so nobody else on your network can claim the site). Pick a username, scan the QR code with Google Authenticator, and type the code it shows. That first account is the **administrator**; add other people in Administration.
- **Inactivity:** you're signed out after **15 minutes** without activity (clicks, typing, scrolling in any open tab). A minute before, a bar counts down with a **Stay signed in** button. The server enforces the same limit, so a page left open on another device can't be used later. A sign-in also ends after **12 hours** at most. Both limits can be changed in Administration → Settings (or set `TRAJECTORYHUB_IDLE_MINUTES` for the default).
- Each portfolio still locks its vault after 15 minutes without activity. **Sign out** is at the top right of the app list and in Trajectory Hub's ☰ menu. Signing in doesn't unlock the vault: Trajectory Hub still asks for your vault passphrase.
- Each code works once. After 5 wrong codes, sign-in is paused with a growing delay.
- **Lost your phone?** An administrator can give you a new authenticator (Administration → Users → Reset authenticator). If every administrator is locked out, remove all accounts and set one up again on this Mac (portfolio data is kept):

```bash
.venv/bin/python server.py --reset-login
```

- The QR code is drawn in your browser (the `qrcode-generator` library, loaded from jsDelivr only during setup and checked against a fixed hash). The authenticator key is stored in the `users` table; sessions are in `sessions` (only a hash of each session token is kept).

## Administration

`/admin` (🛠️ Administration on the app list) is for administrators only.

- **Overview:** users, who's signed in, sign-ins and failed attempts in the last 24 hours, each portfolio's vault and email queue, the email server and the sign-in rules.
- **Users:** add people (each gets their own QR code to scan, shown once), make them an administrator or a member, and choose which apps each may open: Trajectory Hub (Australia), Trajectory Hub (India) and Stock Analyzer. The app list only shows what they may open, and the server refuses the rest. You can also reset someone's authenticator (new phone), sign them out everywhere, disable or delete them. You can't remove your own admin access, and there's always at least one active administrator.
- **Sessions:** everyone signed in now, with device, IP address and last activity; end any session.
- **Sign-in log:** every sign-in, failed attempt (wrong code, disabled account, lock-out), sign-out, inactivity sign-out, vault unlock, wrong vault passphrase, passphrase change, vault created or erased, and every change made in Administration, with time, user, portfolio, IP address and device. Filter it, page back, or download a CSV. Kept for a year (table `auth_log`).
- **Portfolios & passphrases:** when each vault was created and its passphrase last changed, record counts, **Change passphrase** (opens that portfolio's Settings) and **Erase vault** (type ERASE; for a lost passphrase, then restore a backup).
- **Settings:** the inactivity limit and the longest sign-in.

People who may open a portfolio share its data, and still need its vault passphrase.

**Changing a vault passphrase:** open the portfolio, ⚙ Settings → **Vault passphrase**. Enter the current one and the new one: everything is re-encrypted in your browser with the new passphrase and swapped in on the server in one step, so the server never sees either. Backups made before the change still need the old passphrase to restore, so make a fresh backup afterwards.

## Pages

- `/` is the **app launcher**: a card for each app, with a picture and caption.
  - **Trajectory Hub (Australia)** opens your Australian portfolio at `/hub` (`hub.html`), in AUD. Old links such as `/#/cards` are sent on to `/hub#/cards`. The Trajectory Hub logo in its top bar goes back to the launcher.
  - **Trajectory Hub (India)** opens your Indian portfolio at `/india/`: the same app, minus the Superannuation Manager, kept completely separate. It has its **own database** (`trajectoryhub_india`), its own vault and passphrase, its own settings and email alerts. Amounts are in rupees with Indian grouping (₹12,34,567; compact ₹2.37L, ₹1.2Cr). The unlock screen says which portfolio you're opening.
  - Both portfolios run from one copy of the code (`app.js` works out which one it is from the address), so a fix or new feature reaches both. The **Superannuation Manager is Australia only**: the India portfolio has no Superannuation page, menu item, account type, super reminders or super email rule, and its demo data has no super accounts.
  - **Stock Analyzer** opens `/stocks` (`stocks.html`), a coming-soon page for now.
- The launcher and Stock Analyzer pages share `home.css`; their pictures are in `img/`.
- The India database is created on first run, next to the main one. Set `DATABASE_URL_INDIA` to put it elsewhere. Backups are per portfolio: use **Backup** in each one. Erasing one portfolio's vault doesn't touch the other.

## Features

- **Inflow accounts**: payroll, checking, savings, business, rental, investments and more, each with an amount and frequency.
- **Loans**: 15 types (mortgage, auto, student, HELOC, SBA, BNPL…). Each loan stores balance, APR, payment, frequency, due day and term, and shows a payoff estimate.
- **Credit cards** have their own Master Data section (Records → Credit cards). Add as many cards as you like, each with issuer, network, card number, credit limit, balance, purchase APR, repayment, due day and autopay.
  - Cards can be funded by flows like loans and bills. They appear on both maps (gold card-shaped nodes, grouped as "Credit cards" on Home), in the Money Map's Cards tab, in upcoming payments and in Reserved cash.
  - Vaults that stored cards as loans of type Credit Card are moved over automatically on the next unlock, keeping the same ids so flows, statements and planned APR changes stay linked. The Credit Card loan type is removed.
- **Autopay account:** when Autopay is ticked on a loan, credit card or bill, choose the inflow account it comes out of. It shows on the record, in upcoming payments ("from …") and in map tooltips, and **Fund** pre-selects that account. Deleting the account clears the link.
- **Bills**: emoji icons and categories, plus an optional **Statement match text** (how the bill appears on your bank statement; separate alternatives with commas) used by the Bill Manager.
- **Task bar** (left edge): **🏦 Loan Manager**, **💳 Credit Card Manager**, **🧾 Bill Manager**, **🛡️ Insurance Manager** and **🦘 Superannuation Manager** (`#/loans`, `#/cards`, `#/bills`, `#/insurance`, `#/super`). On phones they're at the top of the ☰ menu.
- **Loan Manager** projects every loan from Master Data (credit cards excluded) on a **fortnightly** basis.
  - **Calculation:** 26 repayments a year, with interest charged daily: balance × rate ÷ 365 × 14 days. A repayment entered at another frequency is converted to the same yearly total, or optionally to half the monthly amount.
  - **Portfolio:** total owed, repayments per fortnight, weighted rate, interest still to pay, debt-free date and next repayment.
  - **Charts and strategies:** a stacked debt-balance projection, and payoff strategies (repayments only vs avalanche vs snowball) with an optional extra amount each fortnight.
  - **Loans at a glance:** one row per loan with balance, rate, repayment, next repayment, payoff date, repayments left, interest to go and share of total debt.
  - **Per-loan what-ifs:** extra repayment each fortnight, a one-off lump sum, an offset account balance and a rate stress test (−2% to +5%). Results show payoff date, interest, savings against the baseline, and plain-language insights.
  - **More per-loan projections:** balance and rate charts, principal vs interest by year, a stress-test table (with the repayment needed to keep today's payoff date) and an extra-repayment table. Click a row in either table to apply it.
  - **Amortization schedule:** every fortnightly repayment, grouped by year, with CSV export.
  - **Interest rate changes:** change the rate on any repayment, or add a planned change by date. A change applies from that repayment until the next change, and is saved with the loan (encrypted).
- **Credit Card Manager** works like the Loan Manager for the cards in Master Data → Credit cards, using the same fortnightly engine.
  - **Portfolio:** card balances, total limit and available credit, utilisation (green under 30%, amber under 50%), repayments per fortnight, weighted APR, interest still to pay and the date all cards are cleared.
  - **Charts and strategies:** a stacked balance projection, and avalanche vs snowball across cards with an optional extra amount.
  - **Per-card what-ifs:** your repayment or **minimum only** (2–5% of the balance or $25 a month), an extra repayment, a lump sum, **new purchases each fortnight** (one click fills in the average from your statements), an APR stress test, and a **balance transfer** (promo months, promo rate and fee).
  - **Repayment options table:** minimum only, your repayment, and what it takes to clear the card in 6, 12, 24 or 36 months. Click a row to use it.
  - Insights cover the minimum-payment trap, getting under 30% utilisation, whether a balance transfer pays off after its fee, and what ongoing spending does to the payoff date. The same planned APR changes, per-repayment rate edits and CSV schedule export as loans are available.
  - **Spending analysis from CSV statements:** drop or choose a bank CSV export. The importer detects the delimiter, header row, date order (day/month by default), the date, description and amount columns (or separate debit and credit columns), and which sign means a purchase, including CR/DR suffixes. You can adjust the mapping and preview before importing, and link the statement to a card.
    - After import, the new statement is analysed straight away: total spent vs the previous period, per day, average purchase, payments, interest and fees, largest purchase.
    - Then a category donut and table (with change vs before), spending over time stacked by category, a day-of-week pattern, top merchants, and **recurring charges and subscriptions** with their yearly cost.
    - Possible duplicate charges and unusually large purchases are flagged.
    - Filter by card and by statement or month. Search the transactions and **re-categorise a merchant** (remembered for future uploads).
    - Overlapping statements are de-duplicated. Statements are stored encrypted like everything else, and can be deleted.
  - **Load demo** includes two cards and five sample statements. `samples/sample_card_statement.csv` is a sample bank export for trying the upload.
- **Bill Manager** covers every bill in Master Data → Bills.
  - **Overview:** bills per month and per year, what's due this month and still to pay, the next bill, how many are on autopay, and how much is funded by flows.
  - **Next 12 months:** a bar chart stacked by category with the monthly average, and a **price rise** slider (0–20%) for a what-if. Hover a month to see its bills.
  - **By category:** a donut and table (per month, per year, share). Click a category to filter the bill list.
  - **Savings plan** for bills due less often than monthly (quarterly, annual…): how much to set aside each fortnight, how much should be saved by now, and what each fortnight needs if you start today.
  - **Bills at a glance**, sorted by next due date, with amount, per month, per year, autopay account and funding. Click a bill for its details: due dates for the next 12 months, a price-rise what-if, funding, and its payment history from bank statements.
  - **Bank statement check:** upload a CSV from the account your bills come out of (the same importer as the Credit Card Manager, including separate debit/credit columns). Payments are matched to bills by statement text (or the bill's name), otherwise by an amount within 3% of the bill within 4 days of a due date.
    - Shows which bills were found and how often, the last payment, and **price changes** against the recorded amount, with a one-click **Update** (bills that vary a lot, like groceries, are compared on their average).
    - Flags **possibly missed** payments: due dates with no payment within 6 days, from the first payment found onwards.
    - Lists **recurring charges not set up as bills** with their yearly cost. **＋ Add as bill** opens a pre-filled bill form; **Link to a bill** adds the merchant to an existing bill's match text.
    - Statements can be filtered by account and deleted. They're stored encrypted. `samples/sample_bank_statement.csv` is a sample export to try, and **Load demo** includes three months of a Main Checking statement.
- **Insurance Manager** lists every policy. A policy is a bill in an Insurance category, so it's also funded by flows and shows in the Bill Manager, maps and upcoming payments. Choosing an Insurance category on the bill form shows **Policy details**: type (home, contents, car, health, life, TPD, income protection, pet, travel…), insurer, cover (sum insured), excess and renewal date.
  - Premiums per year, total cover, next renewal and next premium, autopay and funding.
  - Premiums for the next 12 months stacked by policy type, and a by-type donut and table.
  - A policy list sorted by renewal. Each policy shows premium per $1,000 of cover, a renewal what-if (−10% to +20%), insights, and premiums actually paid from bank statements.
  - **Paying yearly instead:** what policies paid monthly or quarterly might save, at an instalment loading you set.
  - **Cover check:** which common types of cover you have, and life cover as a multiple of salary income.
  - Renewals within 30 days appear in the notification reminders.
- **Superannuation Manager** follows Australian super rules for **2026–27** (from 1 July 2026). It works on inflow accounts of type **Superannuation** (existing vaults get the type once on unlock) or Pension / Retirement. Their form shows **Super details**: member (whose super it is), MySuper or Choice product, birth year, retirement age, salary, employer rate (12% Super Guarantee by default), pay frequency, salary sacrifice, personal deductible and after-tax contributions, unused concessional cap carried forward, admin and investment fees, insurance premiums, expected return and the APRA performance test result.
  - **Caps per member**, across all their funds: concessional $32,500 plus carry-forward (total super balance under $500,000), non-concessional $130,000 with the 3- and 2-year bring-forward tiers, Division 293 tax above $250,000, the Low Income Super Tax Offset and the government co-contribution. Super Guarantee is capped at the maximum contribution base, and the per-pay amount shows what Payday Super (paid within 7 days of each payday) should look like.
  - **Projection** month by month: 15% contributions tax, fees, premiums and returns until retirement, then an account-based pension with tax-free earnings up to the $2.1 million transfer balance cap and the legal minimum drawdowns by age. Retirement income is compared with the **ASFA Retirement Standard** (comfortable or modest, single or couple), or a target you set.
  - **What-ifs:** extra salary sacrifice (take-home cost and tax saved at your marginal rate, using the 2026–27 tax rates plus Medicare), investment return, fees and retirement age.
  - Reminders flag a member over a contribution cap and a fund that failed the APRA performance test. All figures are estimates, not financial advice; check current thresholds with the ATO.
- **Notifications** (🔔 in the top bar). The badge counts new activity plus anything urgent, and turns red when something needs attention.
  - **Reminders**, worked out live: manual payments due within 3 days or overdue in the last week (skipped when a bank statement shows the bill was paid), autopays in the next 2 days and the account they come from, Cash in Hand short of this month's payments, cards at 50% of their limit or more, insurance renewals within 30 days, super contributions over a cap, funds that failed the performance test, and autopays with no account set.
  - **Activity**: a dated log of everything you do, grouped by day with the time: adding, editing and deleting records, statement imports and deletes, rate changes, price updates, demo/restore/reset, backups, currency changes and unlocks. Click an entry to go to it.
  - Closing the panel marks activity as read. **Clear activity log** empties it. The log keeps the latest 300 entries, is encrypted like everything else, and survives Load demo, Restore and Reset.
- **Top bar** (in AUD by default; change it with the currency menu):
  - **Cash in Hand**: the total current balance of your inflow accounts, not counting investment accounts. It shows how much is left after the payments still due this month, and turns red if you're short.
  - **Reserved cash for this month**: every loan and bill payment scheduled this month (mortgage, utilities, insurance…), and how much of that is still due.
  - **Investments**: the total balance of accounts whose type counts as an investment. Tick **Counts as investment** on an inflow type in Master Data to include it; "Investments / Dividends" and "Pension / Retirement" count by default.
  - Inflow accounts have a **Current balance** field for these totals.
  - **🔒** next to the bell locks the vault.
  - Below 1500px wide, Load demo, Backup, Restore, Reset and ⚙ Settings move into the ☰ menu.
- **⚙ Settings** (`#/settings`, in the ☰ menu): **email alerts**.
  - Turn alerts on, add up to 5 recipients, and optionally leave dollar amounts out of emails.
  - **Rules** pair a condition with how often to send. Conditions: payments coming up within N days (all, or only ones you pay yourself), manual payments overdue, insurance renewals within N days, Cash in Hand short, card utilisation at or above a percentage, items not covered by flows, bill price changes seen in bank statements, super contribution caps, and a summary (balances, the next 7 days' payments and anything needing attention).
  - How often: **when it happens** (once per item or situation), **daily**, **weekly** on a chosen day, or **monthly** on a chosen date, each at a time you pick. Nothing is sent on days with nothing to report. 👁 previews the email it would send today.
  - **How sending works:** the server can't read your encrypted data, so while the vault is unlocked the browser works out the emails for the next 35 days and queues them on the server, which sends them on time even when the app is closed. Open Trajectory Hub at least once a month to keep them coming. **Queued emails are stored in the database as plain text** (table `mail_queue`, kept 120 days); everything else stays encrypted. Failed sends retry twice, 10 minutes apart. The page shows the queue and a sent log, and has a **Send a test email** button.
- **Home page** (◈ Home): the money map grouped by type and category.
  - There's one node per inflow account type, loan type and bill category, and flows between groups are combined into one link.
  - Click a group to expand it into its individual accounts, loans or bills inside a dashed outline. Click the outline (or **Collapse** on a record's card) to fold it back.
  - Clicking a link between two groups expands both ends. **Expand all** and **Collapse all** work on every group at once.
  - **Upcoming payments** is a collapsible panel on the right of the map. It lists the month's loan payments and bills in date order, with the month's total and the amount still due. ‹ and › move between months.
    - **»** folds it into a slim tab on the right edge that shows the count and amount still due; click the tab to open it again. The map widens to use the space, and the panel remembers whether it was open.
    - On phones it slides out over the map as a drawer. It starts closed, and closes when you pick a payment or press Esc.
    - Click a row to find that loan or bill on the map.
    - Monthly, semi-monthly and faster schedules use the **Due day**. For schedules less often than monthly (quarterly, annual…), and to pin weekly payments to a weekday, set the optional **Next due date** on the loan or bill.
    - Anything that can't be dated is listed as "Not scheduled", with a shortcut to its form.
    - Each payment shows **⟳ Autopay** or **✋ Manual**. Manual payments due within 7 days are highlighted amber. The **All / Autopay / Manual** filter narrows the list, and the header splits the month's total between autopay and manual. Loans and bills both have an **Autopay enabled** checkbox.
- **Money Map page** (◎ Money Map, `#/money`): the detailed map of every account, loan and bill, plus an overview panel listing them with funding status. Its **＋ New** and ✎ buttons take you to the matching Master Data form. On mobile, **Money** and **Manage** in the bottom bar switch between the map and the panel.
- **Account numbers**: inflow accounts, loans and bills each have an optional account number. It's stored encrypted, and lists and tooltips show only the last 4 characters.
- **Master Data page** (⚙ Master Data in the header, or **Data** on mobile) is where everything is created and edited. Its menu has two collapsible groups:
  - **Records**: Inflow accounts, Loans, Bills and Flows, each with its form and list.
  - **Reference Data**: bill categories, inflow account types, loan types, frequencies (with a times-per-year value that drives the monthly conversion) and the emoji icon library.
  - A type or frequency that is still in use can't be deleted, and each reference list has **Restore missing defaults**.
  - Clicking a node's **Edit** or **Fund this** on the map, or Shift+dragging between nodes, opens the right Master Data form pre-filled.
- **Flows**: connect an inflow to a loan, a bill or another account (a transfer). You can add a flow from the form, from **Fund** on anything uncovered, or by dragging on the map (**⇢ Connect** or **Shift+drag**).
- **Network graph** (D3):
  - Three layouts: Flow, Organic and Radial. The Flow layout turns vertical on phones.
  - Animated particles and dashes show the direction of money.
  - Link width follows the amount, and node size follows the monthly value.
  - A ring around each node shows how much of it is funded: green for full, amber for partial, red for none.
  - Hovering highlights a node's connections. Click a node to see its details and edit it.
- **Frequencies**: 10 built in (daily through annual, plus one-time), and you can add your own on the Master Data page. All amounts are converted to monthly figures for comparison.

## Storage and encryption

- Data is stored in **PostgreSQL**. `server.py` serves the site and a small JSON API. The browser can't talk to PostgreSQL directly.
- The main tables:
  - `vault`: one row holding the salt, the iteration count, an encrypted check value and a SHA-256 hash of the API token.
  - `documents`: one row per record, keyed by `(collection, id)`, holding only `iv` and `ct` (ciphertext). Collections are `inflows`, `loans`, `cards`, `bills`, `flows`, `categories`, `inflowTypes`, `loanTypes`, `frequencies`, `statements` (uploaded card statements), `bankStatements` (uploaded bank account statements), `activity` (the notification log) and `meta` (settings).
  - `mail_queue`: email alerts waiting to be sent, and the sent log. Only used if you turn on email alerts; unlike the other tables, these are plain text.
  - `users`, `sessions`, `auth_log` and `app_settings`: sign-in accounts (with role and allowed apps), signed-in sessions, the sign-in log and site settings (see Sign-in and Administration).
- **Encryption happens in the browser.** Every document is encrypted with **AES-256-GCM** before it is sent, so neither the server nor PostgreSQL ever sees your data, passphrase or key.
  - The collection name and id are bound to each record as authenticated data, so records can't be swapped around without detection.
- **Key and token.** One **PBKDF2-SHA256 (310,000 iterations)** run over your passphrase and a random salt gives 64 bytes. The first 32 are the encryption key, kept only in memory. The other 32 are the API token.
  - The server stores only a hash of the token, and rejects any read or write without the right token.
  - After 5 wrong passphrases from one address, that address is locked out for a growing delay.
- **Erase vault** without the passphrase works only for an administrator, on the server machine itself (or from Administration). Everyone else needs the passphrase.
- **Moving from the old browser storage:** if this browser still holds a vault from the IndexedDB version and the database is empty, the first unlock copies its records into PostgreSQL. They move as ciphertext, with nothing decrypted. Once the server returns every record, the browser copy is deleted.
- The vault **auto-locks after 15 minutes** of inactivity. **🔒** (next to the bell) locks it at any time.
- **Backup** downloads an encrypted file. **Restore** imports one; a backup made with a different passphrase asks for that passphrase.
- **There is no recovery.** If you forget the passphrase, the data cannot be decrypted.

## Security

- **Browser protections.** Every page is sent with a strict Content Security Policy (only this site's own scripts, plus d3 and the QR-code library from jsDelivr pinned to an exact version and checked with a Subresource Integrity hash), `X-Frame-Options: DENY` (no framing or clickjacking), `Permissions-Policy` (no camera, microphone or location), `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. The sign-in cookie is `HttpOnly` and `SameSite=Lax` (and `Secure` over HTTPS). API writes need a custom header, so other sites can't forge them.
- **Everything you type is shown as text**, never as HTML, including names, imported statement descriptions and the sign-in log.
- **Limits.** Wrong sign-in codes and wrong vault passphrases lock out with a growing delay; codes can't be reused; test emails are limited to 5 every 10 minutes per user; request bodies are capped at 25 MB.
- **Resilience.** Connections that stall are dropped after 30 seconds. Database connections are pooled, at most 20 per portfolio database (`TRAJECTORYHUB_DB_POOL` to change); a burst of requests queues briefly instead of exhausting PostgreSQL. Over HTTPS, each connection's TLS handshake happens in its own thread, so one stalled client can't hold up everyone else.
- **Known limits (by design):** sign-in is username + authenticator code (no password); the authenticator secrets and queued alert emails are stored unencrypted in the database, so protect database access; HSTS isn't sent because the HTTPS certificate is self-signed for your network.

## Run it

You need PostgreSQL running (for example [Postgres.app](https://postgresapp.com) or the EDB installer) and Python 3 with the `psycopg` driver:

```bash
python3 -m venv .venv
```

```bash
.venv/bin/pip install "psycopg[binary]"
```

```bash
.venv/bin/python server.py
```

Then open http://localhost:8642, set up sign-in the first time (see Sign-in), and pick **Trajectory Hub** (or go straight to http://localhost:8642/hub). On first run the server creates the `trajectoryhub` database and its tables. It logs in as `postgres@localhost:5432` by default; set `DATABASE_URL` to use another server or user.

The password is never stored in the project. Put it in `~/.pgpass`, which PostgreSQL clients read on their own. This prompts for it without echoing it:

```bash
read -rs "PGPW?PostgreSQL password for postgres: " && echo && printf 'localhost:5432:*:postgres:%s\n' "$PGPW" >> ~/.pgpass && chmod 600 ~/.pgpass && unset PGPW
```

If the password contains `:` or `\`, put a `\` before each one in the file.

### Email alerts (optional)

The server sends email through your mail provider's SMTP server. Create `~/.trajectoryhub/smtp.json` on the machine running `server.py` (set `TRAJECTORYHUB_SMTP` to use another path):

```json
{ "host": "smtp.gmail.com", "port": 587, "security": "starttls",
  "username": "you@gmail.com", "password": "your-app-password",
  "from": "you@gmail.com", "fromName": "Trajectory Hub" }
```

`security` is `starttls` (port 587), `ssl` (port 465) or `none`. For Gmail, use an [app password](https://myaccount.google.com/apppasswords), not your normal one. Only the owner may read the file, or the server refuses it:

```bash
chmod 600 ~/.trajectoryhub/smtp.json
```

The password is never sent to the browser. No restart is needed; then turn alerts on in ⚙ Settings.

D3 and the fonts load from public CDNs.

### By machine name (from this Mac or another device on the network)

Plain `http://<machine-name>` can't open the vault, because browsers only allow WebCrypto over HTTPS or `localhost`. Serve HTTPS instead, using the self-signed certificate in `.certs/` (git-ignored):

```bash
.venv/bin/python server.py --tls --port 8643
```

Then open `https://<machine-name>.local:8643` (here: https://Krishnas-MacBook-Pro.local:8643). The browser warns about the certificate once per device; choose to continue. To stop the warning on this Mac, trust `.certs/cert.pem` in Keychain Access.

Every address and device now shares the same vault, because the data lives in PostgreSQL rather than in each browser.

To get rid of the warnings on every device, make a certificate with its own small certificate authority (needs `.venv/bin/pip install cryptography`), restart the server, then trust the authority once per device (see "Trusting the certificate on your devices" below):

```bash
.venv/bin/python deploy/make_cert.py
```

## Hosting on a Windows PC (for the whole network)

Everything needed is in the **`prod_deploy`** folder: the app, double-click `.bat` files (no PowerShell needed), the Python packages for Windows (so it installs without internet) and a step-by-step guide, **`prod_deploy/README.txt`**. In short:

1. On the Mac, export your data: `bash prod_deploy/mac/export-data.sh` (skip to start fresh).
2. On the PC, install **Python 3.13** (tick "Add python.exe to PATH") and **PostgreSQL** (same major version as the Mac or newer; the Mac has 19).
3. Copy `prod_deploy` to the PC, for example `C:\TrajectoryHub`, and put the two `.dump` files in its `import` folder.
4. Right-click **`1-install.bat` → Run as administrator**. This sets up the Python packages, the database login, the HTTPS certificate, a firewall rule for private networks, start-at-boot and nightly backups.
5. Right-click **`2-import-data.bat` → Run as administrator** (or, starting fresh, open `https://localhost:8643` on the PC and set up the first account). Then stop the server on the Mac.
6. On other devices, open `https://<pc-name>:8643`. Once per device, open `/ca.crt` there and trust it, so there are no more warnings.

`status.bat`, `start.bat`, `stop.bat`, `backup-now.bat`, `run-in-window.bat` and `uninstall.bat` cover everyday use. `README.txt` also has two alternatives if the background service or the `.bat` files don't work on your PC: running it in a window, and every step by hand in Command Prompt and the Windows settings screens.

**Rebuild the package after changing the app:**

```bash
.venv/bin/python deploy/build_prod.py
```

The sources are `deploy/windows/` (the `.bat` files, `th_setup.py` and `README.txt`), `deploy/make_cert.py` and `deploy/export-data.sh`. `prod_deploy/` is generated and git-ignored.

### Trusting the certificate on your devices

Open `https://<pc-name>:8643/ca.crt` on each device once. The first time, you'll get a certificate warning; continue to download the file. Then:
- **Windows:** open the file → Install Certificate → Local Machine → "Place all certificates in the following store" → **Trusted Root Certification Authorities**.
- **Mac:** open the file (Keychain Access) → double-click "Trajectory Hub local CA" → Trust → **Always Trust**.
- **iPhone / iPad:** Settings → Profile Downloaded → Install; then Settings → General → About → Certificate Trust Settings → turn on **Trajectory Hub local CA**.
- **Android:** Settings → Security → Encryption & credentials → Install a certificate → **CA certificate** → choose the file.

The authority only vouches for this server. Its private key (`certs\ca-key.pem`) never leaves the PC. Re-making the site certificate (new IP, or every two years) doesn't require trusting it again.

