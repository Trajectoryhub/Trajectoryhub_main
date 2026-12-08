# Test report — 8 Dec 2026

Scope: the whole site: sign-in, app launcher, Trajectory Hub (Australia), Trajectory Hub (India), Stock Analyzer page, Administration and `server.py`. All testing ran against separate test databases (`trajectoryhub_test`, `trajectoryhub_test_india`) on port 8660; the real vaults were not touched.

**Result: 16 issues found and remediated, 8 outstanding (accepted design limits, listed below).**

## What was tested

| Area | How | Result after fixes |
|---|---|---|
| Functional + security API | 131 automated checks: setup, sign-in, code replay, lock-outs, cookies, CSRF, access control per app and role, admin guards, vault create/read/write/rekey/erase, mail validation, idle and maximum session expiry, sign-out, audit log, path traversal, malformed and oversized requests, SQL-injection attempts | 131 / 131 pass (123 before fixes) |
| Stress | 1,000–3,000 requests at 50, 150 and 300 concurrent clients (pages, ping, encrypted data reads and writes); 200 stalled "slowloris" connections; 20 stalled HTTPS handshakes; database offline | 0 errors (74 errors and timeouts before) |
| Browser regression | Every page of both portfolios with demo data, launcher, login, Stock Analyzer, all six Administration tabs, QR enrolment, vault create / wrong passphrase / unlock / reload, inactivity sign-out, old `/#/…` links | All working, no console errors |
| Cross-site scripting | Script payloads in inflow, loan, card, bill and category names, account numbers, imported card and bank statement descriptions, sign-in usernames and browser user-agents | Shown as plain text everywhere; nothing executed |

### Stress numbers (mixed API load)

| Concurrency | Before: errors · p95 · req/s | After: errors · p95 · req/s |
|---|---|---|
| 50 | 0 · 577 ms · 134 | 0 · 113 ms · 503 |
| 150 | 0 · 1,653 ms · 126 | 0 · 372 ms · 494 |
| 300 | 74 (503s, false sign-outs, timeouts) · 5,996 ms · 127 | 0 · 2,290 ms · 401 |
| Login page, 50 | 2 timeouts · max 7.8 s | 0 · max 63 ms |
| 200 stalled connections | never closed | all closed after 30 s |

## Remediated (16)

| # | Severity | Issue | Fix |
|---|---|---|---|
| 1 | High | A member with access to a portfolio could **erase its vault without the passphrase** | Passphrase-less erase is now administrator-only |
| 2 | High | **Stalled connections never timed out**: slowloris-style clients could tie up the server | 30-second socket timeout |
| 3 | High | Over HTTPS, the **TLS handshake ran in the accept loop**: one client that connected and sent nothing froze the HTTPS server for everyone | Handshake moved into each connection's own thread |
| 4 | High | **One database connection per request, unbounded**: at 300 concurrent clients PostgreSQL ran out of connections (503s, signed-in users bounced to the login page); tiny listen backlog caused timeouts even at 50 | Connection pool (20 per database), busy → brief queue / clean 503; backlog 256 |
| 5 | Medium | No Content-Security-Policy, X-Frame-Options or Permissions-Policy (no defence in depth against XSS or clickjacking) | Strict CSP, `X-Frame-Options: DENY`, Permissions-Policy, COOP on every page |
| 6 | Medium | d3 loaded from the CDN **without an integrity hash** (supply-chain risk) | Pinned SRI hash (cross-checked against jsDelivr) |
| 7 | Medium | **Test emails had no rate limit** (could be used to spam through your mail account) | 5 per 10 minutes per user |
| 8 | Medium | Server's log function crashed on some messages, so **when the database was down, or on a server error, the client got a dropped connection** instead of the error message | Logging fixed; verified 503 "Database unavailable" message |
| 9 | Low | Sign-in lock-out table grew without limit; any made-up username created its own entry | Unknown names count against the address only; table pruned |
| 10 | Low | `Server` header disclosed the Python version | Removed |
| 11 | Low | Inline script on the launcher page (blocks a strict CSP) | Moved into `home.js` |
| 12 | Low | A malformed email send time gave a 500 error | Validated (400) |
| 13 | Low | A malformed `Content-Length` gave a 500 error | Validated (400) |
| 14 | Low | Mail-server error text was echoed back to the browser | Generic message; details in the server log |
| 15 | Low (functional) | Money Map: leaving the page mid-animation logged `translate(NaN…)` errors | Zoom guarded against a hidden (zero-size) map |
| 16 | Low (functional) | India portfolio: loan and card tips said "Each extra **$100** / **$50**" | Now uses the portfolio's currency (₹100 / ₹50) |

## Outstanding (8): accepted by design or need your decision

| # | Severity | Item | Why it's open |
|---|---|---|---|
| 1 | Medium | Sign-in is username + authenticator code, no password | Your chosen design. Anyone with the phone (or the secret) can sign in; the vault passphrase still protects the data |
| 2 | Medium | Authenticator secrets are stored unencrypted in the `users` table | The server must read them to check codes; protect database access and backups |
| 3 | Low | Queued alert emails are stored as plain text (`mail_queue`) | Needed so the server can send them while the app is closed (documented) |
| 4 | Low | A deliberate stream of wrong codes for a known username locks that user out for up to 5 minutes | Trade-off that stops code guessing across addresses |
| 5 | Low | Lock-out and rate-limit counters are in memory, so they reset when the server restarts | Fine for one server; would need the database for several |
| 6 | Low | No HSTS header on HTTPS | The certificate is self-signed for your network; HSTS would stop browsers letting you past the warning |
| 7 | Low | CSP allows inline styles (`style-src 'unsafe-inline'`) | The app uses inline style attributes for colours; scripts remain strictly blocked |
| 8 | Low | Fonts, d3 and the QR library come from Google Fonts and jsDelivr | Pinned and integrity-checked; self-hosting would remove the third-party dependency |
