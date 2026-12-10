"""Trajectory Hub server: serves the site and a small JSON API backed by PostgreSQL.

The browser encrypts every document (AES-256-GCM, key derived from the passphrase)
before it is sent, so PostgreSQL only ever stores ciphertext. The server never sees
the passphrase or the encryption key.

API calls are authorized with a token that the browser derives from the passphrase
alongside the encryption key (a different part of the same PBKDF2 output). The
server keeps only a SHA-256 hash of that token.

Usage:
  .venv/bin/python server.py                 # http://localhost:8642 (this Mac only)
  .venv/bin/python server.py --tls --port 8643  # https://<machine-name>.local:8643

Sign-in: every page and API call needs a signed-in session. You sign in with a username and the
6-digit code from an authenticator app (Google Authenticator or similar, RFC 6238 TOTP). The
account is set up once, from this Mac only, on the login page. Forgot your phone? Run
  .venv/bin/python server.py --reset-login
then set it up again.

Administration (/admin, admins only): users (roles, which apps each may open, disable,
reset authenticator, delete), signed-in sessions, the sign-in and activity log, portfolio
vaults (status, erase) and site settings (inactivity limit, longest session).

Email alerts: the browser works out alert emails while the vault is unlocked and queues
them here (plain text, only when email alerts are switched on); a background thread
sends them when they fall due. SMTP settings come from ~/.trajectoryhub/smtp.json
(chmod 600, never from this file). See README.

Portfolios: Trajectory Hub (Australia) at /hub uses DATABASE_URL; Trajectory Hub (India) at
/india/ is the same app on a separate database, DATABASE_URL_INDIA (default: the same server
with "_india" added to the database name). Sign-in accounts live in the main database.

Database: DATABASE_URL (default postgresql://postgres@localhost:5432/trajectoryhub). The
password comes from ~/.pgpass (never from this file). The database
is created on first run if it doesn't exist.
"""
import argparse
import contextlib
import queue
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import ssl
import stat
import socket
import struct
import sys
import threading
import time
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from http import HTTPStatus
from http.cookies import SimpleCookie
from urllib.parse import quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote_plus

import psycopg
from psycopg import sql

ROOT = os.path.dirname(os.path.abspath(__file__))
DATABASE_URL = os.environ.get('DATABASE_URL', 'postgresql://postgres@localhost:5432/trajectoryhub')
_main_db = psycopg.conninfo.conninfo_to_dict(DATABASE_URL).get('dbname') or 'trajectoryhub'
DATABASE_URL_INDIA = os.environ.get('DATABASE_URL_INDIA') or psycopg.conninfo.make_conninfo(DATABASE_URL, dbname=_main_db + '_india')
# each portfolio is the same app on its own database: URL prefix -> database
PORTFOLIOS = {'': DATABASE_URL, '/india': DATABASE_URL_INDIA}
# what the India portfolio serves under /india/ (relative links make its API calls go to /india/api/...)
PORTFOLIO_STATIC = {'/': 'hub.html', '/app.js': 'app.js', '/styles.css': 'styles.css', '/idle.js': 'idle.js'}
# pages anyone can load (the login page and what it needs); everything else needs a session
PUBLIC = {'/login': 'login.html', '/login.html': 'login.html', '/login.css': 'login.css', '/login.js': 'login.js'}
STATIC = {
    **PUBLIC,
    '/': 'index.html', '/index.html': 'index.html', '/home.css': 'home.css', '/home.js': 'home.js', '/idle.js': 'idle.js',            # app launcher
    '/hub': 'hub.html', '/hub.html': 'hub.html', '/app.js': 'app.js', '/styles.css': 'styles.css',  # Trajectory Hub
    '/stocks': 'stocks.html', '/stocks.html': 'stocks.html',                            # Stock Analyzer (coming soon)
    '/admin': 'admin.html', '/admin.html': 'admin.html', '/admin.js': 'admin.js', '/admin.css': 'admin.css',  # Administration
    '/img/admin.svg': 'img/admin.svg', '/img/trajectory-hub.svg': 'img/trajectory-hub.svg', '/img/trajectory-hub-india.svg': 'img/trajectory-hub-india.svg', '/img/stock-analyzer.svg': 'img/stock-analyzer.svg',
}
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}
CERTS_DIR = os.path.join(ROOT, '.certs')     # cert.pem + key.pem for --tls (see deploy/make_cert.py)
SMTP_FILE = os.path.expanduser(os.environ.get('TRAJECTORYHUB_SMTP', '~/.trajectoryhub/smtp.json'))
EMAIL_RE = re.compile(r'^[^@\s<>,;"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$')
MAX_QUEUE = 500
USER_RE = re.compile(r'^[a-z0-9._@-]{3,40}$')
SESSION_COOKIE = 'th_session'
SESSION_HOURS = 12          # default longest sign-in, however active you are (changeable in Administration)
# sign out after this many minutes without activity (TRAJECTORYHUB_IDLE_MINUTES to change)
IDLE_MINUTES = max(1, int(os.environ.get('TRAJECTORYHUB_IDLE_MINUTES', '15')))
ISSUER = 'Trajectory Hub'
APPS = {'au': 'Trajectory Hub (Australia)', 'india': 'Trajectory Hub (India)', 'stocks': 'Stock Analyzer'}
ROLES = ('admin', 'member')
LOG_DAYS = 365              # sign-in log retention
# which app each page belongs to (pages not listed are open to anyone signed in)
PAGE_APP = {'/hub': 'au', '/hub.html': 'au', '/app.js': 'au', '/styles.css': 'au',
            '/stocks': 'stocks', '/stocks.html': 'stocks',
            '/admin': 'admin', '/admin.html': 'admin', '/admin.js': 'admin', '/admin.css': 'admin'}
COLLECTIONS = {'inflows', 'loans', 'cards', 'bills', 'categories', 'flows', 'inflowTypes', 'loanTypes', 'frequencies', 'statements', 'bankStatements', 'activity', 'meta'}
MAX_BODY = 25 * 1024 * 1024
# pages may only run this site's own scripts plus the pinned (integrity-checked) libraries on jsDelivr
CSP = ("default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; "
       "base-uri 'none'; form-action 'self'; object-src 'none'")
ISO_RE = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$')
ID_RE = re.compile(r'^[A-Za-z0-9_.:-]{1,100}$')
B64_RE = re.compile(r'^[A-Za-z0-9+/=]{1,20000000}$')

SCHEMA = """
CREATE TABLE IF NOT EXISTS vault (
  id         smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  salt       text NOT NULL,
  iter       integer NOT NULL,
  check_iv   text NOT NULL,
  check_ct   text NOT NULL,
  auth_hash  bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS documents (
  collection text NOT NULL,
  id         text NOT NULL,
  iv         text NOT NULL,
  ct         text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE TABLE IF NOT EXISTS mail_queue (
  id         text PRIMARY KEY,
  rule       text NOT NULL,
  send_at    timestamptz NOT NULL,
  recipients text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  html       text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'pending',
  attempts   smallint NOT NULL DEFAULT 0,
  error      text,
  sent_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_queue_due ON mail_queue (status, send_at);
CREATE TABLE IF NOT EXISTS users (
  username   text PRIMARY KEY,
  secret     text NOT NULL,
  last_step  bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash bytea PRIMARY KEY,
  username   text NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen timestamptz NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'member';
ALTER TABLE users ADD COLUMN IF NOT EXISTS apps text[] NOT NULL DEFAULT '{au,india,stocks}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by text;
-- the account that existed before roles becomes the administrator
UPDATE users SET role = 'admin'
 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
   AND username = (SELECT username FROM users ORDER BY created_at LIMIT 1);
ALTER TABLE vault ADD COLUMN IF NOT EXISTS rekeyed_at timestamptz;
CREATE TABLE IF NOT EXISTS auth_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  username   text,
  event      text NOT NULL,
  portfolio  text NOT NULL DEFAULT '',
  ip         text,
  user_agent text,
  detail     text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS auth_log_at ON auth_log (at DESC);
CREATE TABLE IF NOT EXISTS app_settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);
"""


def ensure_database(url=DATABASE_URL):
    """Create the database (if missing) and the tables."""
    try:
        conn = psycopg.connect(url, connect_timeout=5)
    except psycopg.OperationalError as e:
        if 'does not exist' not in str(e):
            raise
        info = psycopg.conninfo.conninfo_to_dict(url)
        name = info.get('dbname')
        admin = psycopg.conninfo.make_conninfo(url, dbname='postgres')
        with psycopg.connect(admin, autocommit=True, connect_timeout=5) as c:
            c.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
        print(f'Created database {name}', flush=True)
        conn = psycopg.connect(url, connect_timeout=5)
    with conn:
        conn.execute(SCHEMA)


schema_ready = {url: threading.Event() for url in PORTFOLIOS.values()}
schema_lock = threading.Lock()
request_db = threading.local()      # which portfolio's database the current request uses


class Busy(Exception):
    """Every database connection is in use for longer than a request should wait."""


class Pool:
    """A small connection pool: reuses connections (much faster than one per request) and caps how
    many each database gets, so a burst of requests queues briefly instead of exhausting PostgreSQL."""

    def __init__(self, url, size):
        self.url, self.slots, self.idle = url, threading.BoundedSemaphore(size), queue.LifoQueue()

    @contextlib.contextmanager
    def connection(self):
        if not self.slots.acquire(timeout=POOL_WAIT):
            raise Busy()
        conn = None
        try:
            while conn is None:
                try:
                    conn, used = self.idle.get_nowait()
                except queue.Empty:
                    conn = psycopg.connect(self.url, connect_timeout=5)
                    break
                if conn.closed or conn.broken or time.time() - used > 60:     # drop stale connections
                    conn.close()
                    conn = None
            try:
                yield conn
                conn.commit()
            except BaseException:
                with contextlib.suppress(Exception):
                    conn.rollback()
                raise
        finally:
            if conn is not None:
                if conn.closed or conn.broken or conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
                    with contextlib.suppress(Exception):
                        conn.close()
                else:
                    self.idle.put((conn, time.time()))
            self.slots.release()


POOL_SIZE = int(os.environ.get('TRAJECTORYHUB_DB_POOL', '20'))     # per database; PostgreSQL allows 100 by default
POOL_WAIT = 10
pools = {}


def db(url=None):
    url = url or getattr(request_db, 'url', None) or DATABASE_URL
    if not schema_ready[url].is_set():      # PostgreSQL may have started after this server did
        with schema_lock:
            if not schema_ready[url].is_set():
                ensure_database(url)
                schema_ready[url].set()
    if url not in pools:
        with schema_lock:
            pools.setdefault(url, Pool(url, POOL_SIZE))
    return pools[url].connection()


def smtp_config():
    """Read the SMTP settings file. Returns (config or None, problem or None); the password is never returned to clients."""
    if not os.path.exists(SMTP_FILE):
        return None, f'No SMTP settings yet. Create {SMTP_FILE} (see README).'
    st = os.stat(SMTP_FILE)
    if os.name != 'nt' and st.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        return None, f'{SMTP_FILE} can be read by other users. Run: chmod 600 {SMTP_FILE}'
    try:
        with open(SMTP_FILE, encoding='utf-8') as f:
            c = json.load(f)
    except (OSError, ValueError) as e:
        return None, f'Could not read {SMTP_FILE}: {e}'
    if not isinstance(c, dict) or not c.get('host') or not c.get('from'):
        return None, f'{SMTP_FILE} needs at least "host" and "from".'
    c.setdefault('security', 'starttls')
    c.setdefault('port', 465 if c['security'] == 'ssl' else 587)
    return c, None


def smtp_send(cfg, recipients, subject, text, html=''):
    msg = EmailMessage()
    msg['Subject'] = subject
    msg['From'] = formataddr((cfg.get('fromName') or 'Trajectory Hub', cfg['from']))
    msg['To'] = ', '.join(recipients)
    msg['Message-ID'] = make_msgid(domain=cfg['from'].split('@')[-1])
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype='html')
    ctx = ssl.create_default_context()
    if cfg['security'] == 'ssl':
        conn = smtplib.SMTP_SSL(cfg['host'], int(cfg['port']), timeout=30, context=ctx)
    else:
        conn = smtplib.SMTP(cfg['host'], int(cfg['port']), timeout=30)
    with conn:
        if cfg['security'] == 'starttls':
            conn.starttls(context=ctx)
        if cfg.get('username'):
            conn.login(cfg['username'], cfg.get('password', ''))
        conn.send_message(msg)


def mail_worker():
    """Send queued alert emails as they fall due. Rows are claimed with SKIP LOCKED, so
    several servers sharing one database never send the same email twice."""
    while True:
        time.sleep(30)
        cfg, _ = smtp_config()
        if cfg:
            for url in PORTFOLIOS.values():
                if schema_ready[url].is_set():
                    send_due(cfg, url)


def send_due(cfg, url):
    """Send one portfolio's emails that are due."""
    try:
        with db(url) as conn:
            with conn.transaction():
                rows = conn.execute(
                    "UPDATE mail_queue SET status = 'sending', attempts = attempts + 1 WHERE id IN ("
                    "  SELECT id FROM mail_queue WHERE status = 'pending' AND send_at <= now()"
                    "  ORDER BY send_at LIMIT 20 FOR UPDATE SKIP LOCKED) "
                    "RETURNING id, recipients, subject, body, html, attempts").fetchall()
            for mid, rcpt, subject, body, html, attempts in rows:
                try:
                    smtp_send(cfg, rcpt.split(','), subject, body, html)
                    conn.execute("UPDATE mail_queue SET status = 'sent', sent_at = now(), error = NULL WHERE id = %s", (mid,))
                except Exception as e:  # noqa: BLE001
                    # retry twice, ten minutes apart, then give up
                    conn.execute("UPDATE mail_queue SET status = %s, error = %s, send_at = now() + interval '10 minutes' WHERE id = %s",
                                 ('pending' if attempts < 3 else 'failed', str(e)[:300], mid))
                conn.commit()
            # keep the sent log for 120 days; a crash mid-send leaves 'sending' rows, retried after 15 minutes
            conn.execute("DELETE FROM mail_queue WHERE status IN ('sent', 'failed') AND created_at < now() - interval '120 days'")
            conn.execute("UPDATE mail_queue SET status = 'pending' WHERE status = 'sending' AND send_at < now() - interval '15 minutes'")
            conn.commit()
    except Exception as e:  # noqa: BLE001
        print(f'mail ({psycopg.conninfo.conninfo_to_dict(url).get("dbname")}): {e}', flush=True)


class Limiter:
    """Slows down passphrase guessing: after 5 failures, lock the client out with a growing delay."""

    def __init__(self):
        self.lock, self.fails = threading.Lock(), {}

    def blocked(self, ip):
        with self.lock:
            n, until = self.fails.get(ip, (0, 0))
            return max(0, until - time.time())

    def fail(self, ip):
        with self.lock:
            if len(self.fails) > 10_000:        # forget entries whose lock-out has passed
                now = time.time()
                self.fails = {k: v for k, v in self.fails.items() if v[1] > now - 3600}
            n, _ = self.fails.get(ip, (0, 0))
            n += 1
            self.fails[ip] = (n, time.time() + (min(300, 2 ** (n - 5)) if n >= 5 else 0))

    def ok(self, ip):
        with self.lock:
            self.fails.pop(ip, None)


class Bucket:
    """At most `n` actions per `per` seconds for each key."""

    def __init__(self, n, per):
        self.n, self.per, self.lock, self.hits = n, per, threading.Lock(), {}

    def take(self, key):
        with self.lock:
            now = time.time()
            recent = [t for t in self.hits.get(key, []) if t > now - self.per]
            if len(recent) >= self.n:
                self.hits[key] = recent
                return False
            self.hits[key] = recent + [now]
            return True


limiter = Limiter()
login_limiter = Limiter()
mail_limiter = Bucket(5, 600)       # test emails per user


# ---- authenticator codes (RFC 6238: HMAC-SHA1, 30-second steps, 6 digits)
def totp_at(secret_b32, step):
    key = base64.b32decode(secret_b32 + '=' * (-len(secret_b32) % 8))
    h = hmac.new(key, struct.pack('>Q', step), hashlib.sha1).digest()
    o = h[-1] & 15
    return f'{(int.from_bytes(h[o:o + 4], "big") & 0x7FFFFFFF) % 1000000:06d}'


def totp_check(secret_b32, code, last_step=0):
    """The time step the code belongs to (allowing one step of clock drift), or None. A step
    at or before last_step was already used, so the same code can't be replayed."""
    code = re.sub(r'\s', '', str(code or ''))
    if not re.fullmatch(r'\d{6}', code):
        return None
    now = int(time.time() // 30)
    for step in (now - 1, now, now + 1):
        if step > last_step and hmac.compare_digest(totp_at(secret_b32, step), code):
            return step
    return None


pending_setup = {}          # username -> (secret, expires): an account being set up, not yet confirmed
pending_lock = threading.Lock()

_settings_cache = {'at': 0, 'vals': {}}


def site_setting(key, default):
    """A number from app_settings (set in Administration), else the default. Cached for 10 s."""
    if time.time() - _settings_cache['at'] > 10:
        try:
            with db(DATABASE_URL) as conn:
                _settings_cache['vals'] = dict(conn.execute('SELECT key, value FROM app_settings').fetchall())
        except psycopg.Error:
            pass
        _settings_cache['at'] = time.time()
    try:
        return int(_settings_cache['vals'].get(key, default))
    except ValueError:
        return default


def idle_minutes():
    return site_setting('idle_minutes', IDLE_MINUTES)


def session_hours():
    return site_setting('session_hours', SESSION_HOURS)


def new_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')


def otp_uri(user, secret):
    return (f'otpauth://totp/{quote(ISSUER)}:{quote(user)}?secret={secret}'
            f'&issuer={quote(ISSUER)}&algorithm=SHA1&digits=6&period=30')


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


class SignedOut(ApiError):
    pass


def need(cond, msg='Bad request', status=400):
    if not cond:
        raise ApiError(status, msg)


def rec(r):
    need(isinstance(r, dict) and isinstance(r.get('iv'), str) and isinstance(r.get('ct'), str)
         and B64_RE.match(r['iv']) and B64_RE.match(r['ct']), 'Expected an encrypted record {iv, ct}')
    return r


def doc(r):
    rec(r)
    need(isinstance(r.get('id'), str) and ID_RE.match(r['id']), 'Bad document id')
    return r


class Handler(BaseHTTPRequestHandler):
    server_version = 'TrajectoryHub'
    sys_version = ''
    protocol_version = 'HTTP/1.1'
    timeout = 30        # drop connections that stall (slow or idle clients can't tie up threads)

    def setup(self):
        super().setup()
        if isinstance(self.connection, ssl.SSLSocket):      # TLS handshake here, in this connection's thread
            self.connection.do_handshake()

    # ---- plumbing
    def log_message(self, fmt, *args):
        if fmt.startswith('Request timed out'):
            return      # idle or stalled connections being dropped
        status = str(args[1]) if fmt.startswith('"%s" %s') and len(args) > 1 else ''
        if not status or status[:1] in '45' or getattr(self, 'path', '').startswith('/api/'):
            super().log_message(fmt, *args)

    def send(self, status, body=b'', ctype='application/json', extra=None):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()')
        if ctype.startswith('text/html'):
            self.send_header('Content-Security-Policy', CSP)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def json(self, status, obj):
        self.send(status, json.dumps(obj, separators=(',', ':')).encode())

    def body(self):
        n = self.headers.get('Content-Length') or '0'
        need(n.isdigit(), 'Bad Content-Length')
        n = int(n)
        need(n <= MAX_BODY, 'Request too large', 413)
        if not n:
            return {}
        need((self.headers.get('Content-Type') or '').startswith('application/json'), 'Expected JSON', 415)
        try:
            return json.loads(self.rfile.read(n))
        except ValueError:
            raise ApiError(400, 'Invalid JSON')

    def client_ip(self):
        return self.client_address[0]

    def is_local(self):
        return self.client_ip() in ('127.0.0.1', '::1', '::ffff:127.0.0.1')

    def authorize(self, cur):
        ip = self.client_ip()
        wait = limiter.blocked(ip)
        if wait:
            raise ApiError(429, f'Too many wrong passphrases. Try again in {int(wait) + 1} s.')
        token = (self.headers.get('Authorization') or '').removeprefix('Bearer ').strip()
        row = cur.execute('SELECT auth_hash FROM vault WHERE id = 1').fetchone()
        need(row, 'No vault yet', 404)
        if not token or not hmac.compare_digest(bytes(row[0]), hashlib.sha256(token.encode()).digest()):
            limiter.fail(ip)
            # logged once this request's database connection is released (see api())
            self.pending_audit = ('vault_wrong_passphrase', getattr(self, 'sess', {}).get('user'), '', self.portfolio_key())
            time.sleep(0.4)
            raise ApiError(401, 'Wrong passphrase')
        limiter.ok(ip)

    # ---- sessions
    secure_cookies = False

    def session_token_hash(self):
        c = SimpleCookie()
        try:
            c.load(self.headers.get('Cookie') or '')
        except Exception:  # noqa: BLE001
            return None
        tok = c.get(SESSION_COOKIE)
        return hashlib.sha256(tok.value.encode()).digest() if tok and tok.value else None

    def session(self):
        """The signed-in user as {user, role, apps}, or None. Ends sessions that sat idle too long
        or belong to a disabled account."""
        h = self.session_token_hash()
        if not h:
            return None
        with db(DATABASE_URL) as conn:
            row = conn.execute("SELECT s.username, s.last_seen < now() - %s * interval '1 minute', u.role, u.apps, u.disabled "
                               'FROM sessions s JOIN users u USING (username) '
                               'WHERE s.token_hash = %s AND s.expires_at > now()', (idle_minutes(), h)).fetchone()
            if not row:
                return None
            if row[1] or row[4]:
                conn.execute('DELETE FROM sessions WHERE token_hash = %s', (h,))
                if row[1]:
                    self.audit(conn, 'session_expired', row[0], f'no activity for {idle_minutes()} minutes')
                return None
            # activity keeps it going (written at most every 20 seconds)
            conn.execute("UPDATE sessions SET last_seen = now() WHERE token_hash = %s AND last_seen < now() - interval '20 seconds'", (h,))
        return {'user': row[0], 'role': row[2], 'apps': list(row[3] or [])}

    def session_user(self):
        sess = self.session()
        return sess['user'] if sess else None

    @staticmethod
    def may_open(sess, app):
        if not app:
            return True
        if app == 'admin':
            return sess['role'] == 'admin'
        return app in sess['apps']

    def portfolio_key(self):
        return 'india' if getattr(request_db, 'url', DATABASE_URL) == DATABASE_URL_INDIA else 'au'

    def audit(self, conn, event, user=None, detail='', portfolio=''):
        """Add an entry to the sign-in and activity log (in the main database)."""
        ua = (self.headers.get('User-Agent') or '')[:300]
        conn.execute('INSERT INTO auth_log (username, event, portfolio, ip, user_agent, detail) VALUES (%s, %s, %s, %s, %s, %s)',
                     (user, event, portfolio, self.client_ip(), ua, str(detail)[:500]))

    def audit_now(self, event, user=None, detail='', portfolio=''):
        try:
            with db(DATABASE_URL) as conn:
                self.audit(conn, event, user, detail, portfolio)
        except psycopg.Error as e:
            self.log_error('audit: %s', e)

    def cookie(self, value, max_age):
        return (f'{SESSION_COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax'
                + ('; Secure' if self.secure_cookies else ''))

    def start_session(self, conn, user):
        tok = secrets.token_urlsafe(32)
        hours = session_hours()
        conn.execute("DELETE FROM sessions WHERE expires_at < now() OR last_seen < now() - %s * interval '1 minute'", (idle_minutes(),))
        conn.execute(f"DELETE FROM auth_log WHERE at < now() - interval '{LOG_DAYS} days'")
        conn.execute("INSERT INTO sessions (token_hash, username, expires_at, ip, user_agent) VALUES (%s, %s, now() + %s * interval '1 hour', %s, %s)",
                     (hashlib.sha256(tok.encode()).digest(), user, hours, self.client_ip(), (self.headers.get('User-Agent') or '')[:300]))
        conn.execute('UPDATE users SET last_login = now() WHERE username = %s', (user,))
        return self.cookie(tok, hours * 3600)

    # ---- routing
    def do_HEAD(self):
        self.do_GET()

    def portfolio_path(self):
        """The request path without its portfolio prefix; also points db() at that portfolio."""
        full = self.path.split('?', 1)[0]
        for prefix, url in PORTFOLIOS.items():
            if prefix and (full == prefix or full.startswith(prefix + '/')):
                request_db.url = url
                return prefix, full[len(prefix):] or '', full
        request_db.url = DATABASE_URL
        return '', full, full

    def do_GET(self):
        prefix, path, full = self.portfolio_path()
        if path == '/ca.crt' and not prefix:      # public: lets other devices trust this site's HTTPS certificate
            ca = os.path.join(CERTS_DIR, 'ca.crt')
            if not os.path.isfile(ca):
                return self.send(404, b'Not found', 'text/plain; charset=utf-8')
            with open(ca, 'rb') as f:
                return self.send(200, f.read(), 'application/x-x509-ca-cert', {'Content-Disposition': 'attachment; filename="trajectory-hub-ca.crt"'})
        if prefix and not path:     # /india -> /india/ so its relative links resolve inside it
            return self.send(301, b'', 'text/plain; charset=utf-8', {'Location': prefix + '/'})
        if path.startswith('/api/'):
            return self.api('GET', path)
        name = (PORTFOLIO_STATIC if prefix else STATIC).get(path)
        if not name:
            return self.send(404, b'Not found', 'text/plain; charset=utf-8')
        if prefix or path not in PUBLIC:
            try:
                sess = self.session()
            except Busy:
                return self.send(503, b'Busy, try again in a moment.', 'text/plain; charset=utf-8', {'Retry-After': '2'})
            except psycopg.OperationalError:
                sess = None     # the login page explains what's wrong with the database
            if not sess:
                return self.send(302, b'', 'text/plain; charset=utf-8', {'Location': '/login?next=' + quote(full)})
            app = 'india' if prefix == '/india' else PAGE_APP.get(path)
            if not self.may_open(sess, app):
                return self.send(302, b'', 'text/plain; charset=utf-8', {'Location': '/?denied=' + app})
        with open(os.path.join(ROOT, name), 'rb') as f:
            data = f.read()
        self.send(200, data, TYPES[os.path.splitext(name)[1]])

    def do_POST(self):
        self.api('POST', self.portfolio_path()[1])

    def do_PUT(self):
        self.api('PUT', self.portfolio_path()[1])

    def do_DELETE(self):
        self.api('DELETE', self.portfolio_path()[1])

    def api(self, method, path):
        try:
            # simple CSRF guard: API writes must come from this page's own fetch() calls
            if method != 'GET':
                need(self.headers.get('X-Requested-With') == 'trajectoryhub', 'Forbidden', 403)
            parts = path.strip('/').split('/')[1:]
            route = (method, parts[0] if parts else '')
            if route[1] == 'auth':
                return self.auth(method, parts[1:])
            sess = self.session()
            if not sess:
                raise SignedOut(401, 'Your sign-in has expired. Sign in again.')
            self.sess = sess
            if route[1] == 'admin':
                need(not self.path.startswith('/india/'), 'Not found', 404)
                need(self.may_open(sess, 'admin'), 'Only administrators can do that.', 403)
                return self.admin(method, parts[1:])
            need(self.may_open(sess, self.portfolio_key()), "You don't have access to this portfolio.", 403)
            handler = {
                ('GET', 'vault'): self.get_vault, ('POST', 'vault'): self.create_vault, ('DELETE', 'vault'): self.erase_vault,
                ('GET', 'data'): self.get_data, ('PUT', 'docs'): self.put_docs, ('POST', 'delete'): self.delete_docs,
                ('POST', 'replace'): self.replace_all, ('POST', 'rekey'): self.rekey,
                ('GET', 'mail'): self.mail_status, ('POST', 'mail'): self.mail_post,
            }.get(route)
            need(handler, 'Not found', 404)
            handler(parts[1:])
        except SignedOut as e:
            self.json(e.status, {'error': str(e), 'signedOut': True})
        except Busy:
            self.send(503, b'{"error":"The server is busy. Try again in a moment."}', extra={'Retry-After': '2'})
        except ApiError as e:
            if getattr(self, 'pending_audit', None):
                self.audit_now(*self.pending_audit)
                self.pending_audit = None
            self.json(e.status, {'error': str(e)})
        except psycopg.OperationalError as e:
            self.log_error('database unavailable: %s', e)
            login = 'password' in str(e) or 'authentication' in str(e)
            self.json(503, {'error': 'PostgreSQL rejected the login. Add its password to ~/.pgpass (see README).' if login
                            else 'Database unavailable. Is PostgreSQL running?'})
        except Exception as e:  # noqa: BLE001
            self.log_error('error: %r', e)
            self.json(500, {'error': 'Server error'})

    # ---- sign-in
    def auth(self, method, parts):
        action = '/'.join(parts)
        if method == 'GET' and action == 'status':
            with db(DATABASE_URL) as conn:
                has = conn.execute('SELECT EXISTS (SELECT 1 FROM users)').fetchone()[0]
            sess = self.session() or {}
            return self.json(200, {'user': sess.get('user'), 'role': sess.get('role'), 'apps': sess.get('apps', []),
                                   'setup': not has, 'canSetup': self.is_local(), 'idleMinutes': idle_minutes()})
        need(method == 'POST', 'Not found', 404)
        body = self.body()
        if action == 'ping':      # the page reports activity, so reading a page counts as being active
            user = self.session_user()
            if not user:
                raise SignedOut(401, 'Signed out after inactivity.')
            return self.json(200, {'user': user, 'idleMinutes': idle_minutes()})
        user = str(body.get('username') or '').strip().lower()[:41]
        ip = self.client_ip()
        if action == 'logout':
            h = self.session_token_hash()
            if h:
                with db(DATABASE_URL) as conn:
                    row = conn.execute('DELETE FROM sessions WHERE token_hash = %s RETURNING username', (h,)).fetchone()
                    if row:
                        idle = body.get('reason') == 'idle'
                        self.audit(conn, 'signed_out_idle' if idle else 'signed_out', row[0],
                                   f'no activity for {idle_minutes()} minutes' if idle else '')
            return self.send(200, b'{"ok":true}', extra={'Set-Cookie': self.cookie('', 0)})
        if action in ('setup', 'setup/confirm'):
            # only from this Mac, and only before an account exists: nobody else on the network can claim it
            need(self.is_local(), 'Set up the account on the computer running Trajectory Hub, opening the site there at localhost.', 403)
            need(USER_RE.match(user), 'Use 3 to 40 letters, numbers, dots, dashes or @ for the username.')
            with db(DATABASE_URL) as conn:
                need(not conn.execute('SELECT EXISTS (SELECT 1 FROM users)').fetchone()[0], 'An account already exists. Sign in instead.', 409)
                with pending_lock:
                    if action == 'setup':
                        secret = new_secret()
                        pending_setup.clear()
                        pending_setup[user] = (secret, time.time() + 600)
                        return self.json(200, {'secret': secret, 'uri': otp_uri(user, secret)})
                    secret, exp = pending_setup.get(user, (None, 0))
                    need(secret and exp > time.time(), 'Setup timed out. Start again.', 410)
                    step = totp_check(secret, body.get('code'))
                    need(step, "That code doesn't match. Check the time on your phone is set automatically, and use the newest code.", 401)
                    pending_setup.clear()
                with conn.transaction():
                    conn.execute("INSERT INTO users (username, secret, last_step, role, apps) VALUES (%s, %s, %s, 'admin', %s)",
                                 (user, secret, step, list(APPS)))
                    cookie = self.start_session(conn, user)
                    self.audit(conn, 'account_setup', user, 'first account, administrator')
            return self.send(200, json.dumps({'ok': True, 'user': user}).encode(), extra={'Set-Cookie': cookie})
        need(action == 'login', 'Not found', 404)
        wait = max(login_limiter.blocked(ip), login_limiter.blocked('u:' + user))
        if wait:
            self.audit_now('sign_in_failed', user[:40] or None, 'locked out after too many wrong codes')
            raise ApiError(429, f'Too many wrong codes. Try again in {int(wait) + 1} s.')
        with db(DATABASE_URL) as conn:
            row = conn.execute('SELECT secret, last_step, disabled FROM users WHERE username = %s FOR UPDATE', (user,)).fetchone()
            step = row and totp_check(row[0], body.get('code'), row[1])
            if not step or row[2]:
                login_limiter.fail(ip)
                if row:     # lock out real accounts only; unknown names count against the address
                    login_limiter.fail('u:' + user)
                reason = 'unknown username' if not row else 'account disabled' if row[2] and step else 'wrong code'
                self.audit(conn, 'sign_in_failed', user[:40] or None, reason)
                conn.commit()
                time.sleep(0.4)
                raise ApiError(401, 'This account is disabled. Ask an administrator.' if row and row[2] and step else 'Wrong username or code.')
            conn.execute('UPDATE users SET last_step = %s WHERE username = %s', (step, user))
            cookie = self.start_session(conn, user)
            self.audit(conn, 'signed_in', user)
        login_limiter.ok(ip)
        login_limiter.ok('u:' + user)
        return self.send(200, json.dumps({'ok': True, 'user': user}).encode(), extra={'Set-Cookie': cookie})

    # ---- handlers
    def get_vault(self, _):
        with db() as conn:
            row = conn.execute('SELECT salt, iter FROM vault WHERE id = 1').fetchone()
        self.json(200, {'hasVault': bool(row), **({'salt': row[0], 'iter': row[1]} if row else {})})

    def create_vault(self, _):
        b = self.body()
        need(isinstance(b.get('salt'), str) and B64_RE.match(b['salt']), 'Bad salt')
        need(isinstance(b.get('iter'), int) and 100_000 <= b['iter'] <= 10_000_000, 'Bad iteration count')
        rec(b.get('check'))
        need(isinstance(b.get('auth'), str) and 40 <= len(b['auth']) <= 100, 'Bad auth token')
        docs = b.get('docs')  # optional: initial ciphertext (used when migrating from the browser's IndexedDB)
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            cur.execute('LOCK TABLE vault IN EXCLUSIVE MODE')
            need(not cur.execute('SELECT 1 FROM vault').fetchone(), 'A vault already exists', 409)
            cur.execute('DELETE FROM documents')
            cur.execute('INSERT INTO vault (salt, iter, check_iv, check_ct, auth_hash) VALUES (%s, %s, %s, %s, %s)',
                        (b['salt'], b['iter'], b['check']['iv'], b['check']['ct'], hashlib.sha256(b['auth'].encode()).digest()))
            if docs:
                self.insert_all(cur, docs)
        self.audit_now('vault_created', self.sess['user'], '', self.portfolio_key())
        self.json(201, {'ok': True})

    def erase_vault(self, _):
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            # Without the passphrase (the "forgot passphrase" case) only an administrator on this Mac may erase.
            if not (self.is_local() and self.sess['role'] == 'admin'):
                self.authorize(cur)
            cur.execute('DELETE FROM documents')
            cur.execute('DELETE FROM vault')
            cur.execute('DELETE FROM mail_queue')
        self.audit_now('vault_erased', self.sess['user'], 'from the portfolio (forgot passphrase)', self.portfolio_key())
        self.json(200, {'ok': True})

    def get_data(self, _):
        with db() as conn:
            cur = conn.cursor()
            self.authorize(cur)
            check = cur.execute('SELECT check_iv, check_ct FROM vault WHERE id = 1').fetchone()
            out = {c: [] for c in COLLECTIONS if c != 'meta'}
            settings = None
            for c, i, iv, ct in cur.execute('SELECT collection, id, iv, ct FROM documents'):
                if c == 'meta':
                    if i == 'settings':
                        settings = {'id': i, 'iv': iv, 'ct': ct}
                elif c in out:
                    out[c].append({'id': i, 'iv': iv, 'ct': ct})
        if self.headers.get('X-Vault-Unlock') == '1':
            self.audit_now('vault_unlocked', self.sess['user'], '', self.portfolio_key())
        self.json(200, {'check': {'iv': check[0], 'ct': check[1]}, 'collections': out, 'settings': settings})

    def put_docs(self, parts):
        need(len(parts) == 1 and parts[0] in COLLECTIONS, 'Unknown collection', 404)
        docs = self.body().get('docs')
        need(isinstance(docs, list) and docs, 'Expected docs')
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            self.authorize(cur)
            cur.executemany(
                'INSERT INTO documents (collection, id, iv, ct) VALUES (%s, %s, %s, %s) '
                'ON CONFLICT (collection, id) DO UPDATE SET iv = EXCLUDED.iv, ct = EXCLUDED.ct, updated_at = now()',
                [(parts[0], d['id'], d['iv'], d['ct']) for d in map(doc, docs)])
        self.json(200, {'ok': True, 'saved': len(docs)})

    def delete_docs(self, parts):
        need(len(parts) == 1 and parts[0] in COLLECTIONS, 'Unknown collection', 404)
        ids = self.body().get('ids')
        need(isinstance(ids, list) and all(isinstance(i, str) and ID_RE.match(i) for i in ids), 'Expected ids')
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            self.authorize(cur)
            cur.execute('DELETE FROM documents WHERE collection = %s AND id = ANY(%s)', (parts[0], ids))
        self.json(200, {'ok': True})

    def replace_all(self, _):
        docs = self.body().get('docs')
        need(isinstance(docs, dict), 'Expected docs by collection')
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            self.authorize(cur)
            cur.execute('DELETE FROM documents')
            self.insert_all(cur, docs)
        self.json(200, {'ok': True})

    def rekey(self, _):
        """Change the vault passphrase: the browser re-encrypted everything with the new key and
        sends it all; it replaces the old vault in one transaction (authorized by the old passphrase)."""
        b = self.body()
        need(isinstance(b.get('salt'), str) and B64_RE.match(b['salt']), 'Bad salt')
        need(isinstance(b.get('iter'), int) and 100_000 <= b['iter'] <= 10_000_000, 'Bad iteration count')
        rec(b.get('check'))
        need(isinstance(b.get('auth'), str) and 40 <= len(b['auth']) <= 100, 'Bad auth token')
        need(isinstance(b.get('docs'), dict) and b['docs'].get('meta'), 'Expected every record')
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            cur.execute('LOCK TABLE vault IN EXCLUSIVE MODE')
            self.authorize(cur)
            cur.execute('DELETE FROM documents')
            self.insert_all(cur, b['docs'])
            cur.execute('UPDATE vault SET salt = %s, iter = %s, check_iv = %s, check_ct = %s, auth_hash = %s, rekeyed_at = now() WHERE id = 1',
                        (b['salt'], b['iter'], b['check']['iv'], b['check']['ct'], hashlib.sha256(b['auth'].encode()).digest()))
        self.audit_now('passphrase_changed', self.sess['user'], '', self.portfolio_key())
        self.json(200, {'ok': True})

    # ---- administration (admins only; checked in api())
    def admin(self, method, parts):
        me = self.sess['user']
        what = parts[0] if parts else ''
        target = parts[1].lower() if len(parts) > 1 else ''
        sub = parts[2] if len(parts) > 2 else ''
        body = self.body() if method == 'POST' else {}

        def admins_left(conn, excluding):
            return conn.execute("SELECT count(*) FROM users WHERE role = 'admin' AND NOT disabled AND username <> %s", (excluding,)).fetchone()[0]

        def clean_apps(v):
            need(isinstance(v, list) and all(a in APPS for a in v), 'Unknown app')
            return [a for a in APPS if a in v]

        if (method, what) == ('GET', 'overview'):
            out = {'portfolios': [], 'apps': APPS, 'roles': ROLES, 'me': me}
            with db(DATABASE_URL) as conn:
                out['users'] = conn.execute("SELECT count(*), count(*) FILTER (WHERE role = 'admin'), count(*) FILTER (WHERE disabled) FROM users").fetchone()
                out['sessions'] = conn.execute("SELECT count(*) FROM sessions WHERE expires_at > now() AND last_seen > now() - %s * interval '1 minute'", (idle_minutes(),)).fetchone()[0]
                out['failed24h'] = conn.execute("SELECT count(*) FROM auth_log WHERE event IN ('sign_in_failed', 'vault_wrong_passphrase') AND at > now() - interval '24 hours'").fetchone()[0]
                out['signins24h'] = conn.execute("SELECT count(*) FROM auth_log WHERE event = 'signed_in' AND at > now() - interval '24 hours'").fetchone()[0]
            for key, url in (('au', DATABASE_URL), ('india', DATABASE_URL_INDIA)):
                with db(url) as conn:
                    v = conn.execute('SELECT created_at, rekeyed_at FROM vault WHERE id = 1').fetchone()
                    d = conn.execute('SELECT count(*), max(updated_at) FROM documents').fetchone()
                    m = conn.execute("SELECT count(*) FILTER (WHERE status = 'pending'), count(*) FILTER (WHERE status = 'failed') FROM mail_queue").fetchone()
                out['portfolios'].append({'key': key, 'name': APPS[key], 'database': psycopg.conninfo.conninfo_to_dict(url).get('dbname'),
                                          'hasVault': bool(v), 'created': v and v[0].isoformat(), 'passphraseChanged': v and v[1] and v[1].isoformat(),
                                          'records': d[0], 'lastChange': d[1] and d[1].isoformat(), 'mailPending': m[0], 'mailFailed': m[1]})
            cfg, problem = smtp_config()
            out['smtp'] = {'configured': bool(cfg), 'problem': problem, 'host': cfg and cfg['host']}
            out['settings'] = {'idleMinutes': idle_minutes(), 'sessionHours': session_hours()}
            out['u'] = dict(zip(('total', 'admins', 'disabled'), out.pop('users')))
            return self.json(200, out)

        if (method, what) == ('GET', 'users'):
            with db(DATABASE_URL) as conn:
                rows = conn.execute("SELECT u.username, u.role, u.apps, u.disabled, u.created_at, u.created_by, u.last_login, "
                                    "(SELECT count(*) FROM sessions s WHERE s.username = u.username AND s.expires_at > now() "
                                    " AND s.last_seen > now() - %s * interval '1 minute') FROM users u ORDER BY u.created_at", (idle_minutes(),)).fetchall()
            return self.json(200, {'users': [{'username': r[0], 'role': r[1], 'apps': list(r[2] or []), 'disabled': r[3],
                                              'created': r[4].isoformat(), 'createdBy': r[5], 'lastLogin': r[6] and r[6].isoformat(),
                                              'sessions': r[7], 'me': r[0] == me} for r in rows]})

        if (method, what) == ('POST', 'users') and not target:
            user = str(body.get('username') or '').strip().lower()
            need(USER_RE.match(user), 'Use 3 to 40 letters, numbers, dots, dashes or @ for the username.')
            role = body.get('role', 'member')
            need(role in ROLES, 'Unknown role')
            apps = clean_apps(body.get('apps', []))
            secret = new_secret()
            with db(DATABASE_URL) as conn, conn.transaction():
                need(not conn.execute('SELECT 1 FROM users WHERE username = %s', (user,)).fetchone(), 'That username is taken.', 409)
                conn.execute('INSERT INTO users (username, secret, role, apps, created_by) VALUES (%s, %s, %s, %s, %s)',
                             (user, secret, role, apps, me))
                self.audit(conn, 'user_created', me, f'{user} ({role}; apps: {", ".join(apps) or "none"})')
            return self.json(201, {'username': user, 'secret': secret, 'uri': otp_uri(user, secret)})

        if what == 'users' and target and method == 'POST':
            with db(DATABASE_URL) as conn, conn.transaction():
                row = conn.execute('SELECT role, apps, disabled FROM users WHERE username = %s FOR UPDATE', (target,)).fetchone()
                need(row, 'No such user', 404)
                if sub == '':
                    role = body.get('role', row[0])
                    need(role in ROLES, 'Unknown role')
                    apps = clean_apps(body['apps']) if 'apps' in body else list(row[1])
                    disabled = bool(body.get('disabled', row[2]))
                    if target == me:
                        need(role == 'admin' and not disabled, "You can't remove your own administrator access or disable yourself.", 409)
                    if row[0] == 'admin' and (role != 'admin' or disabled):
                        need(admins_left(conn, target) > 0, 'Keep at least one active administrator.', 409)
                    conn.execute('UPDATE users SET role = %s, apps = %s, disabled = %s WHERE username = %s', (role, apps, disabled, target))
                    if disabled:
                        conn.execute('DELETE FROM sessions WHERE username = %s', (target,))
                    changes = []
                    if role != row[0]:
                        changes.append(f'role {row[0]} → {role}')
                    if apps != list(row[1]):
                        changes.append(f'apps: {", ".join(apps) or "none"}')
                    if disabled != row[2]:
                        changes.append('disabled' if disabled else 'enabled')
                    self.audit(conn, 'user_updated', me, f'{target}: {"; ".join(changes) or "no change"}')
                    return self.json(200, {'ok': True})
                if sub == 'reset':
                    secret = new_secret()
                    conn.execute('UPDATE users SET secret = %s, last_step = 0 WHERE username = %s', (secret, target))
                    conn.execute('DELETE FROM sessions WHERE username = %s', (target,))
                    self.audit(conn, 'authenticator_reset', me, target)
                    return self.json(200, {'username': target, 'secret': secret, 'uri': otp_uri(target, secret)})
                if sub == 'signout':
                    n = conn.execute('DELETE FROM sessions WHERE username = %s', (target,)).rowcount
                    self.audit(conn, 'sessions_ended', me, f'{target}: {n} session(s)')
                    return self.json(200, {'ended': n})
                if sub == 'delete':
                    need(target != me, "You can't delete your own account.", 409)
                    if row[0] == 'admin':
                        need(admins_left(conn, target) > 0, 'Keep at least one active administrator.', 409)
                    conn.execute('DELETE FROM users WHERE username = %s', (target,))
                    self.audit(conn, 'user_deleted', me, target)
                    return self.json(200, {'ok': True})
            raise ApiError(404, 'Not found')

        if (method, what) == ('GET', 'sessions'):
            mine = self.session_token_hash()
            with db(DATABASE_URL) as conn:
                rows = conn.execute("SELECT encode(token_hash, 'hex'), username, ip, user_agent, created_at, last_seen, expires_at FROM sessions "
                                    "WHERE expires_at > now() AND last_seen > now() - %s * interval '1 minute' ORDER BY last_seen DESC", (idle_minutes(),)).fetchall()
            return self.json(200, {'sessions': [{'id': r[0][:16], 'user': r[1], 'ip': r[2], 'device': r[3], 'started': r[4].isoformat(),
                                                 'lastSeen': r[5].isoformat(), 'expires': r[6].isoformat(), 'current': bool(mine) and r[0] == mine.hex()}
                                                for r in rows]})
        if method == 'POST' and what == 'sessions' and target and sub == 'end':
            need(re.fullmatch(r'[0-9a-f]{16}', target), 'Bad session id')
            with db(DATABASE_URL) as conn:
                row = conn.execute("DELETE FROM sessions WHERE encode(token_hash, 'hex') LIKE %s RETURNING username", (target + '%',)).fetchone()
                need(row, 'That session has already ended.', 404)
                self.audit(conn, 'session_ended_by_admin', me, row[0])
            return self.json(200, {'ok': True})

        if (method, what) == ('GET', 'log'):
            q = dict(x.split('=', 1) for x in (self.path.split('?', 1)[1:] or [''])[0].split('&') if '=' in x)
            q = {k: unquote_plus(v) for k, v in q.items()}
            where, args = ['true'], []
            if q.get('user'):
                where.append('username = %s'); args.append(q['user'].lower())
            if q.get('event'):
                where.append('event = %s'); args.append(q['event'])
            if q.get('failed') == '1':
                where.append("event IN ('sign_in_failed', 'vault_wrong_passphrase')")
            if q.get('before', '').isdigit():
                where.append('id < %s'); args.append(int(q['before']))
            limit = min(500, int(q['limit'])) if q.get('limit', '').isdigit() else 200
            with db(DATABASE_URL) as conn:
                rows = conn.execute(f"SELECT id, at, username, event, portfolio, ip, user_agent, detail FROM auth_log WHERE {' AND '.join(where)} "
                                    f'ORDER BY id DESC LIMIT {limit}', args).fetchall()
            return self.json(200, {'entries': [{'id': r[0], 'at': r[1].isoformat(), 'user': r[2], 'event': r[3], 'portfolio': r[4],
                                                'ip': r[5], 'device': r[6], 'detail': r[7]} for r in rows]})

        if (method, what) == ('POST', 'settings'):
            vals = {}
            if 'idleMinutes' in body:
                v = body['idleMinutes']
                need(isinstance(v, int) and 1 <= v <= 240, 'Inactivity limit: 1 to 240 minutes')
                vals['idle_minutes'] = v
            if 'sessionHours' in body:
                v = body['sessionHours']
                need(isinstance(v, int) and 1 <= v <= 168, 'Longest session: 1 to 168 hours')
                vals['session_hours'] = v
            need(vals, 'Nothing to change')
            with db(DATABASE_URL) as conn, conn.transaction():
                for k, v in vals.items():
                    conn.execute('INSERT INTO app_settings (key, value) VALUES (%s, %s) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', (k, str(v)))
                self.audit(conn, 'settings_changed', me, ', '.join(f'{k.replace("_", " ")} = {v}' for k, v in vals.items()))
            _settings_cache['at'] = 0
            return self.json(200, {'ok': True})

        if method == 'POST' and what == 'vaults' and target in ('au', 'india') and sub == 'erase':
            need(body.get('confirm') == 'ERASE', 'Type ERASE to confirm.')
            with db(DATABASE_URL if target == 'au' else DATABASE_URL_INDIA) as conn, conn.transaction():
                n = conn.execute('SELECT count(*) FROM documents').fetchone()[0]
                conn.execute('DELETE FROM documents')
                conn.execute('DELETE FROM vault')
                conn.execute('DELETE FROM mail_queue')
            self.audit_now('vault_erased', me, f'by an administrator; {n} records deleted', target)
            return self.json(200, {'ok': True, 'deleted': n})

        raise ApiError(404, 'Not found')

    # ---- email alerts
    def mail_status(self, _):
        cfg, problem = smtp_config()
        with db() as conn:
            cur = conn.cursor()
            self.authorize(cur)
            pending = cur.execute("SELECT count(*), min(send_at) FROM mail_queue WHERE status IN ('pending', 'sending')").fetchone()
            log = cur.execute("SELECT id, rule, subject, recipients, status, error, coalesce(sent_at, send_at) FROM mail_queue "
                              "WHERE status IN ('sent', 'failed') OR (status = 'pending' AND attempts > 0) ORDER BY coalesce(sent_at, send_at) DESC LIMIT 60").fetchall()
            upcoming = cur.execute("SELECT id, rule, subject, send_at FROM mail_queue WHERE status = 'pending' ORDER BY send_at LIMIT 15").fetchall()
        self.json(200, {
            'configured': bool(cfg), 'problem': problem, 'file': SMTP_FILE,
            'smtp': {'host': cfg['host'], 'port': cfg['port'], 'from': cfg['from'], 'security': cfg['security']} if cfg else None,
            'pending': pending[0], 'next': pending[1].isoformat() if pending[1] else None,
            'upcoming': [{'id': i, 'rule': r, 'subject': s, 'at': a.isoformat()} for i, r, s, a in upcoming],
            'log': [{'id': i, 'rule': r, 'subject': s, 'to': t, 'status': st, 'error': e, 'at': a.isoformat()} for i, r, s, t, st, e, a in log],
        })

    def mail_post(self, parts):
        action = parts[0] if parts else ''
        b = self.body()
        need(action in ('queue', 'test'), 'Not found', 404)
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            self.authorize(cur)
            if action == 'test':
                need(mail_limiter.take(self.sess['user']), 'Too many test emails. Try again in a few minutes.', 429)
                to = b.get('to')
                need(isinstance(to, list) and 0 < len(to) <= 5 and all(isinstance(x, str) and EMAIL_RE.match(x) for x in to), 'Enter valid email addresses')
                cfg, problem = smtp_config()
                need(cfg, problem or 'Email is not set up', 409)
                try:
                    smtp_send(cfg, to, str(b.get('subject') or 'Trajectory Hub test email')[:200], str(b.get('text') or 'Email alerts are working.')[:20000], str(b.get('html') or '')[:100000])
                except Exception as e:  # noqa: BLE001
                    self.log_error('test email: %r', e)
                    raise ApiError(502, f'The mail server refused the message ({type(e).__name__}). Check the SMTP settings; details are in the server log.')
                cur.execute("INSERT INTO mail_queue (id, rule, send_at, recipients, subject, body, status, sent_at) VALUES (%s, 'test', now(), %s, %s, '', 'sent', now()) "
                            "ON CONFLICT (id) DO NOTHING", ('test:' + str(time.time()), ','.join(to), str(b.get('subject') or 'Test email')[:200]))
                return self.json(200, {'ok': True})
            # replace everything still pending with the newly planned emails; ids already sent are skipped
            items = b.get('items')
            need(isinstance(items, list) and len(items) <= MAX_QUEUE, f'Expected up to {MAX_QUEUE} items')
            cur.execute("DELETE FROM mail_queue WHERE status = 'pending' AND attempts = 0")
            rows = []
            for it in items:
                need(isinstance(it, dict) and isinstance(it.get('id'), str) and ID_RE.match(it['id']), 'Bad item id')
                to = it.get('to')
                need(isinstance(to, list) and 0 < len(to) <= 5 and all(isinstance(x, str) and EMAIL_RE.match(x) for x in to), 'Bad recipients')
                need(isinstance(it.get('at'), str) and isinstance(it.get('subject'), str) and isinstance(it.get('text'), str), 'Bad item')
                need(ISO_RE.match(it['at']), 'Bad send time')
                rows.append((it['id'], str(it.get('rule') or '')[:60], it['at'], ','.join(to), it['subject'][:200], it['text'][:20000], str(it.get('html') or '')[:100000]))
            if rows:
                cur.executemany('INSERT INTO mail_queue (id, rule, send_at, recipients, subject, body, html) VALUES (%s, %s, %s, %s, %s, %s, %s) '
                                'ON CONFLICT (id) DO NOTHING', rows)
        self.json(200, {'ok': True, 'queued': len(rows)})

    @staticmethod
    def insert_all(cur, docs):
        need(isinstance(docs, dict) and set(docs) <= COLLECTIONS, 'Unknown collection')
        rows = [(c, d['id'], d['iv'], d['ct']) for c, lst in docs.items() for d in map(doc, lst or [])]
        if rows:
            cur.executemany('INSERT INTO documents (collection, id, iv, ct) VALUES (%s, %s, %s, %s)', rows)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256
    allow_reuse_address = os.name != 'nt'
    tls = None

    def server_bind(self):
        if os.name == 'nt':
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def get_request(self):
        sock, addr = self.socket.accept()
        if self.tls:    # the handshake happens later, in the connection's own thread (see Handler.setup)
            sock = self.tls.wrap_socket(sock, server_side=True, do_handshake_on_connect=False)
        return sock, addr

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], (OSError, ssl.SSLError, socket.timeout)):
            return      # dropped, timed out or non-TLS clients: nothing to report
        super().handle_error(request, client_address)


def lan_addresses():
    """This computer's IPv4 addresses on the local network (best effort)."""
    ips = set()
    with contextlib.suppress(OSError):
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as u:
        u.connect(('192.0.2.1', 9))      # picks the outgoing interface; nothing is sent
        ips.add(u.getsockname()[0])
    return sorted(ip for ip in ips if not ip.startswith(('127.', '169.254.')))


def main():
    global CERTS_DIR
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--port', type=int, default=8642)
    ap.add_argument('--tls', action='store_true', help='serve HTTPS to the whole network using .certs/cert.pem and key.pem')
    ap.add_argument('--pidfile', help='write the process id to this file (used by the Windows tools to stop the server)')
    ap.add_argument('--certs', default=CERTS_DIR, help='folder holding cert.pem and key.pem (default: .certs)')
    ap.add_argument('--reset-login', action='store_true', help='delete the sign-in account and all sessions, then exit')
    args = ap.parse_args()
    if args.reset_login:
        ensure_database()
        with psycopg.connect(DATABASE_URL, connect_timeout=5) as conn:
            n = conn.execute('DELETE FROM users').rowcount
        print(f'Removed {n} sign-in account(s). Open the site at localhost on this computer to set one up again.')
        return
    CERTS_DIR = os.path.abspath(args.certs)
    if args.pidfile:
        with open(args.pidfile, 'w') as f:
            f.write(str(os.getpid()))
    Handler.secure_cookies = args.tls
    try:
        for url in PORTFOLIOS.values():
            ensure_database(url)
            schema_ready[url].set()
    except psycopg.OperationalError as e:
        print(f'WARNING: PostgreSQL is not reachable ({str(e).splitlines()[0]}).\n'
              f'         Start PostgreSQL (or set DATABASE_URL). The site will connect once it is up.', flush=True)
    host = '' if args.tls else '127.0.0.1'
    httpd = Server((host, args.port), Handler)
    scheme, name = 'http', 'localhost'
    if args.tls:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(os.path.join(CERTS_DIR, 'cert.pem'), os.path.join(CERTS_DIR, 'key.pem'))
        httpd.tls = ctx
        scheme, name = 'https', socket.gethostname()
    safe = psycopg.conninfo.conninfo_to_dict(DATABASE_URL)
    safe.pop('password', None)
    india = psycopg.conninfo.conninfo_to_dict(DATABASE_URL_INDIA).get('dbname')
    print(f'Trajectory Hub on {scheme}://{name}:{args.port}/  (PostgreSQL: {safe.get("host", "localhost")}/{safe.get("dbname")}, India: {india})', flush=True)
    if args.tls:
        print(f'  Other devices on the network: {", ".join(f"https://{ip}:{args.port}/" for ip in lan_addresses()) or "(no network address found)"}', flush=True)
    threading.Thread(target=mail_worker, daemon=True, name='mail').start()
    httpd.serve_forever()


if __name__ == '__main__':
    main()
