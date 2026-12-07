# Trajectoryhub_main

**Trajectory Hub** maps where every dollar goes. You add your income accounts, loans and bills, connect them with flows, and see the result as an interactive network graph. It works on desktop and mobile.

## Features

- **Inflow accounts**: payroll, checking, savings, business, rental, investments and more, each with an amount and frequency.
- **Loans**: 16 types (mortgage, auto, student, credit card, HELOC, SBA, BNPL…). Each loan stores balance, APR, payment, frequency, due day and term, and shows a payoff estimate.
- **Bills**: emoji icons and categories.
- **Home page** (◈ Home): the money map grouped by type and category.
  - There's one node per inflow account type, loan type and bill category, and flows between groups are combined into one link.
  - Click a group to expand it into its individual accounts, loans or bills inside a dashed outline. Click the outline (or **Collapse** on a record's card) to fold it back.
  - Clicking a link between two groups expands both ends. **Expand all** and **Collapse all** work on every group at once.
  - **Upcoming payments** at the bottom lists the month's loan payments and bills in date order, with the month's total and the amount still due. ‹ and › move between months.
    - Click a row to find that loan or bill on the map. The panel can be collapsed, and it remembers that.
    - Monthly, semi-monthly and faster schedules use the **Due day**. For schedules less often than monthly (quarterly, annual…), and to pin weekly payments to a weekday, set the optional **Next due date** on the loan or bill.
    - Anything that can't be dated is listed as "Not scheduled", with a shortcut to its form.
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

- Data is stored in **IndexedDB**, the browser's built-in NoSQL document database. Each collection (`inflows`, `loans`, `bills`, `flows`, plus the master-data stores `categories`, `inflowTypes`, `loanTypes`, `frequencies`) is its own object store.
- Every document is **encrypted with AES-256-GCM** before it is written. Only a random id stays in plaintext. The collection name and id are bound to each record as authenticated data, so records cannot be swapped around without detection.
- The key is derived from your passphrase with **PBKDF2-SHA256 (310,000 iterations)** and a random salt. The key is non-extractable and kept only in memory. The passphrase is never stored.
- The vault **auto-locks after 15 minutes** of inactivity. **🔒 Lock** locks it at any time.
- **Backup** downloads an encrypted file. **Restore** imports one; a backup made with a different passphrase asks for that passphrase.
- **There is no recovery.** If you forget the passphrase, the data cannot be decrypted.

## Run it

It is a static site with no build step. WebCrypto needs a secure context, so serve the site over `http://localhost` or `https://`:

```bash
python3 -m http.server 8642
```

Then open http://localhost:8642. D3 and the fonts load from public CDNs.
