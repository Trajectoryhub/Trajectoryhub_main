# Trajectoryhub_main

**Trajectory Hub** maps where every dollar goes. You add your income accounts, loans and bills, connect them with flows, and see the result as an interactive network graph. It works on desktop and mobile.

## Features

- **Inflow accounts**: payroll, checking, savings, business, rental, investments and more, each with an amount and frequency.
- **Loans**: 16 types (mortgage, auto, student, credit card, HELOC, SBA, BNPL…). Each loan stores balance, APR, payment, frequency, due day and term, and shows a payoff estimate.
- **Bills**: emoji icons and categories.
- **Task bar** (left edge): **🏦 Loan Manager**, **📈 Stocks** and **💳 Credit Card Manager**. Each opens its own page (`#/loans`, `#/stocks`, `#/cards`); for now they are placeholders. On phones they're at the top of the ☰ menu.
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
  - `documents`: one row per record, keyed by `(collection, id)`, holding only `iv` and `ct` (ciphertext). Collections are `inflows`, `loans`, `bills`, `flows`, `categories`, `inflowTypes`, `loanTypes`, `frequencies` and `meta` (settings).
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
