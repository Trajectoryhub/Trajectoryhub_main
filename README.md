# Trajectoryhub_main

**Trajectory Hub** maps where every dollar goes. You add your income accounts, loans and bills, connect them with flows, and see the result as an interactive network graph. It works on desktop and mobile.

## Features

- **Inflow accounts**: payroll, checking, savings, business, rental, investments and more, each with an amount and frequency.
- **Loans**: 15 types (mortgage, auto, student, HELOC, SBA, BNPL…). Each loan stores balance, APR, payment, frequency, due day and term, and shows a payoff estimate.
- **Credit cards** have their own Master Data section (Records → Credit cards). Add as many cards as you like, each with issuer, network, card number, credit limit, balance, purchase APR, repayment, due day and autopay.
  - Cards can be funded by flows like loans and bills. They appear on both maps (gold card-shaped nodes, grouped as "Credit cards" on Home), in the Money Map's Cards tab, in upcoming payments and in Reserved cash.
  - Vaults that stored cards as loans of type Credit Card are moved over automatically on the next unlock, keeping the same ids so flows, statements and planned APR changes stay linked. The Credit Card loan type is removed.
- **Autopay account:** when Autopay is ticked on a loan, credit card or bill, choose the inflow account it comes out of. It shows on the record, in upcoming payments ("from …") and in map tooltips, and **Fund** pre-selects that account. Deleting the account clears the link.
- **Bills**: emoji icons and categories, plus an optional **Statement match text** (how the bill appears on your bank statement; separate alternatives with commas) used by the Bill Manager.
- **Task bar** (left edge): **🏦 Loan Manager**, **📈 Stocks**, **💳 Credit Card Manager**, **🧾 Bill Manager**, **🛡️ Insurance Manager** and **🦘 Superannuation Manager** (`#/loans`, `#/stocks`, `#/cards`, `#/bills`, `#/insurance`, `#/super`). On phones they're at the top of the ☰ menu. Stocks is a placeholder for now.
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
- **Superannuation Manager** works on inflow accounts of type **Superannuation** (new; existing vaults get it once on unlock) or Pension / Retirement. Their form shows **Super details**: salary, employer rate (12% default), salary sacrifice, after-tax contributions, investment and admin fees, insurance premiums inside super, expected return, birth year and retirement age.
  - Balance, projected balance at retirement (today's and future dollars), how long it lasts at a retirement income you set, this financial year's concessional contributions and the yearly fees.
  - A month-by-month projection: salary growth, 15% contributions tax (plus Division 293 above $250,000), percentage and dollar fees, insurance premiums and returns. Chart in today's or future dollars.
  - **What-ifs:** extra salary sacrifice per fortnight (with the take-home cost and tax saved at your marginal rate), investment return, a change in fees, and retirement age.
  - Where the retirement balance comes from (contributions, earnings, tax, fees), contributions this financial year against the concessional and non-concessional caps, and an accounts table.
  - **Assumptions** (caps, salary growth, inflation, return in retirement, retirement income, plan-to age) are editable and saved. Caps default to $30,000 and $120,000; check the current figures with the ATO. All figures are estimates, not financial advice.
- **Notifications** (🔔 in the top bar). The badge counts new activity plus anything urgent, and turns red when something needs attention.
  - **Reminders**, worked out live: manual payments due within 3 days or overdue in the last week (skipped when a bank statement shows the bill was paid), autopays in the next 2 days and the account they come from, Cash in Hand short of this month's payments, cards at 50% of their limit or more, insurance renewals within 30 days, super contributions over the concessional cap, and autopays with no account set.
  - **Activity**: a dated log of everything you do, grouped by day with the time: adding, editing and deleting records, statement imports and deletes, rate changes, price updates, demo/restore/reset, backups, currency changes and unlocks. Click an entry to go to it.
  - Closing the panel marks activity as read. **Clear activity log** empties it. The log keeps the latest 300 entries, is encrypted like everything else, and survives Load demo, Restore and Reset.
- **Top bar** (in AUD by default; change it with the currency menu):
  - **Cash in Hand**: the total current balance of your inflow accounts, not counting investment accounts. It shows how much is left after the payments still due this month, and turns red if you're short.
  - **Reserved cash for this month**: every loan and bill payment scheduled this month (mortgage, utilities, insurance…), and how much of that is still due.
  - **Investments**: the total balance of accounts whose type counts as an investment. Tick **Counts as investment** on an inflow type in Master Data to include it; "Investments / Dividends" and "Pension / Retirement" count by default.
  - Inflow accounts have a **Current balance** field for these totals.
  - Below 1500px wide, Load demo, Backup, Restore, Reset and Lock move into the ☰ menu.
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
- There are two tables:
  - `vault`: one row holding the salt, the iteration count, an encrypted check value and a SHA-256 hash of the API token.
  - `documents`: one row per record, keyed by `(collection, id)`, holding only `iv` and `ct` (ciphertext). Collections are `inflows`, `loans`, `cards`, `bills`, `flows`, `categories`, `inflowTypes`, `loanTypes`, `frequencies`, `statements` (uploaded card statements), `bankStatements` (uploaded bank account statements), `activity` (the notification log) and `meta` (settings).
- **Encryption happens in the browser.** Every document is encrypted with **AES-256-GCM** before it is sent, so neither the server nor PostgreSQL ever sees your data, passphrase or key.
  - The collection name and id are bound to each record as authenticated data, so records can't be swapped around without detection.
- **Key and token.** One **PBKDF2-SHA256 (310,000 iterations)** run over your passphrase and a random salt gives 64 bytes. The first 32 are the encryption key, kept only in memory. The other 32 are the API token.
  - The server stores only a hash of the token, and rejects any read or write without the right token.
  - After 5 wrong passphrases from one address, that address is locked out for a growing delay.
- **Erase vault** without the passphrase works only from the server machine itself.
- **Moving from the old browser storage:** if this browser still holds a vault from the IndexedDB version and the database is empty, the first unlock copies its records into PostgreSQL. They move as ciphertext, with nothing decrypted. Once the server returns every record, the browser copy is deleted.
- The vault **auto-locks after 15 minutes** of inactivity. **🔒 Lock** locks it at any time.
- **Backup** downloads an encrypted file. **Restore** imports one; a backup made with a different passphrase asks for that passphrase.
- **There is no recovery.** If you forget the passphrase, the data cannot be decrypted.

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

Then open http://localhost:8642. On first run the server creates the `trajectoryhub` database and its tables. It logs in as `postgres@localhost:5432` by default; set `DATABASE_URL` to use another server or user.

The password is never stored in the project. Put it in `~/.pgpass`, which PostgreSQL clients read on their own. This prompts for it without echoing it:

```bash
read -rs "PGPW?PostgreSQL password for postgres: " && echo && printf 'localhost:5432:*:postgres:%s\n' "$PGPW" >> ~/.pgpass && chmod 600 ~/.pgpass && unset PGPW
```

If the password contains `:` or `\`, put a `\` before each one in the file.

D3 and the fonts load from public CDNs.

### By machine name (from this Mac or another device on the network)

Plain `http://<machine-name>` can't open the vault, because browsers only allow WebCrypto over HTTPS or `localhost`. Serve HTTPS instead, using the self-signed certificate in `.certs/` (git-ignored):

```bash
.venv/bin/python server.py --tls --port 8643
```

Then open `https://<machine-name>.local:8643` (here: https://Krishnas-MacBook-Pro.local:8643). The browser warns about the certificate once per device; choose to continue. To stop the warning on this Mac, trust `.certs/cert.pem` in Keychain Access.

Every address and device now shares the same vault, because the data lives in PostgreSQL rather than in each browser.
