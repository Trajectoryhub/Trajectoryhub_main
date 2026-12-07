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

Email alerts: the browser works out alert emails while the vault is unlocked and queues
them here (plain text, only when email alerts are switched on); a background thread
sends them when they fall due. SMTP settings come from ~/.trajectoryhub/smtp.json
(chmod 600, never from this file). See README.

Database: DATABASE_URL (default postgresql://postgres@localhost:5432/trajectoryhub). The
password comes from ~/.pgpass (never from this file). The database
is created on first run if it doesn't exist.
"""
import argparse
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
import struct
import threading
import time
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from http import HTTPStatus
from http.cookies import SimpleCookie
from urllib.parse import quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
from psycopg import sql

ROOT = os.path.dirname(os.path.abspath(__file__))
DATABASE_URL = os.environ.get('DATABASE_URL', 'postgresql://postgres@localhost:5432/trajectoryhub')
# pages anyone can load (the login page and what it needs); everything else needs a session
PUBLIC = {'/login': 'login.html', '/login.html': 'login.html', '/login.css': 'login.css', '/login.js': 'login.js'}
STATIC = {
    **PUBLIC,
    '/': 'index.html', '/index.html': 'index.html', '/home.css': 'home.css', '/home.js': 'home.js',            # app launcher
    '/hub': 'hub.html', '/hub.html': 'hub.html', '/app.js': 'app.js', '/styles.css': 'styles.css',  # Trajectory Hub
    '/stocks': 'stocks.html', '/stocks.html': 'stocks.html',                            # Stock Analyzer (coming soon)
    '/img/trajectory-hub.svg': 'img/trajectory-hub.svg', '/img/stock-analyzer.svg': 'img/stock-analyzer.svg',
}
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}
SMTP_FILE = os.path.expanduser(os.environ.get('TRAJECTORYHUB_SMTP', '~/.trajectoryhub/smtp.json'))
EMAIL_RE = re.compile(r'^[^@\s<>,;"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$')
MAX_QUEUE = 500
USER_RE = re.compile(r'^[a-z0-9._@-]{3,40}$')
SESSION_COOKIE = 'th_session'
SESSION_HOURS = 12
ISSUER = 'Trajectory Hub'
COLLECTIONS = {'inflows', 'loans', 'cards', 'bills', 'categories', 'flows', 'inflowTypes', 'loanTypes', 'frequencies', 'statements', 'bankStatements', 'activity', 'meta'}
MAX_BODY = 25 * 1024 * 1024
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
"""


def ensure_database():
    """Create the database (if missing) and the tables."""
    try:
        conn = psycopg.connect(DATABASE_URL, connect_timeout=5)
    except psycopg.OperationalError as e:
        if 'does not exist' not in str(e):
            raise
        info = psycopg.conninfo.conninfo_to_dict(DATABASE_URL)
        name = info.get('dbname')
        admin = psycopg.conninfo.make_conninfo(DATABASE_URL, dbname='postgres')
        with psycopg.connect(admin, autocommit=True, connect_timeout=5) as c:
            c.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
        print(f'Created database {name}', flush=True)
        conn = psycopg.connect(DATABASE_URL, connect_timeout=5)
    with conn:
        conn.execute(SCHEMA)


schema_ready = threading.Event()
schema_lock = threading.Lock()


def db():
    if not schema_ready.is_set():           # PostgreSQL may have started after this server did
        with schema_lock:
            if not schema_ready.is_set():
                ensure_database()
                schema_ready.set()
    return psycopg.connect(DATABASE_URL, connect_timeout=5)


def smtp_config():
    """Read the SMTP settings file. Returns (config or None, problem or None); the password is never returned to clients."""
    if not os.path.exists(SMTP_FILE):
        return None, f'No SMTP settings yet. Create {SMTP_FILE} (see README).'
    st = os.stat(SMTP_FILE)
    if st.st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        return None, f'{SMTP_FILE} can be read by other users. Run: chmod 600 {SMTP_FILE}'
    try:
        with open(SMTP_FILE) as f:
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
        if not schema_ready.is_set():
            continue
        try:
            cfg, _ = smtp_config()
            if not cfg:
                continue
            with db() as conn:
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
            print(f'mail: {e}', flush=True)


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
            n, _ = self.fails.get(ip, (0, 0))
            n += 1
            self.fails[ip] = (n, time.time() + (min(300, 2 ** (n - 5)) if n >= 5 else 0))

    def ok(self, ip):
        with self.lock:
            self.fails.pop(ip, None)


limiter = Limiter()
login_limiter = Limiter()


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
    protocol_version = 'HTTP/1.1'

    # ---- plumbing
    def log_message(self, fmt, *args):
        if self.path.startswith('/api/') or args and str(args[1])[:1] in '45':
            super().log_message(fmt, *args)

    def send(self, status, body=b'', ctype='application/json', extra=None):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def json(self, status, obj):
        self.send(status, json.dumps(obj, separators=(',', ':')).encode())

    def body(self):
        n = int(self.headers.get('Content-Length') or 0)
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
            time.sleep(0.4)
            raise ApiError(401, 'Wrong passphrase')
        limiter.ok(ip)

    # ---- sessions
    secure_cookies = False

    def session_user(self):
        c = SimpleCookie()
        try:
            c.load(self.headers.get('Cookie') or '')
        except Exception:  # noqa: BLE001
            return None
        tok = c.get(SESSION_COOKIE)
        if not tok or not tok.value:
            return None
        with db() as conn:
            row = conn.execute('SELECT username FROM sessions WHERE token_hash = %s AND expires_at > now()',
                               (hashlib.sha256(tok.value.encode()).digest(),)).fetchone()
        return row[0] if row else None

    def cookie(self, value, max_age):
        return (f'{SESSION_COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax'
                + ('; Secure' if self.secure_cookies else ''))

    def start_session(self, conn, user):
        tok = secrets.token_urlsafe(32)
        conn.execute('DELETE FROM sessions WHERE expires_at < now()')
        conn.execute("INSERT INTO sessions (token_hash, username, expires_at) VALUES (%s, %s, now() + %s * interval '1 hour')",
                     (hashlib.sha256(tok.encode()).digest(), user, SESSION_HOURS))
        return self.cookie(tok, SESSION_HOURS * 3600)

    # ---- routing
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path.startswith('/api/'):
            return self.api('GET', path)
        name = STATIC.get(path)
        if not name:
            return self.send(404, b'Not found', 'text/plain; charset=utf-8')
        if path not in PUBLIC:
            try:
                user = self.session_user()
            except psycopg.OperationalError:
                user = None     # the login page explains what's wrong with the database
            if not user:
                return self.send(302, b'', 'text/plain; charset=utf-8', {'Location': '/login?next=' + quote(path)})
        with open(os.path.join(ROOT, name), 'rb') as f:
            data = f.read()
        self.send(200, data, TYPES[os.path.splitext(name)[1]])

    def do_POST(self):
        self.api('POST', self.path.split('?', 1)[0])

    def do_PUT(self):
        self.api('PUT', self.path.split('?', 1)[0])

    def do_DELETE(self):
        self.api('DELETE', self.path.split('?', 1)[0])

    def api(self, method, path):
        try:
            # simple CSRF guard: API writes must come from this page's own fetch() calls
            if method != 'GET':
                need(self.headers.get('X-Requested-With') == 'trajectoryhub', 'Forbidden', 403)
            parts = path.strip('/').split('/')[1:]
            route = (method, parts[0] if parts else '')
            if route[1] == 'auth':
                return self.auth(method, parts[1:])
            if not self.session_user():
                raise SignedOut(401, 'Your sign-in has expired. Sign in again.')
            handler = {
                ('GET', 'vault'): self.get_vault, ('POST', 'vault'): self.create_vault, ('DELETE', 'vault'): self.erase_vault,
                ('GET', 'data'): self.get_data, ('PUT', 'docs'): self.put_docs, ('POST', 'delete'): self.delete_docs,
                ('POST', 'replace'): self.replace_all,
                ('GET', 'mail'): self.mail_status, ('POST', 'mail'): self.mail_post,
            }.get(route)
            need(handler, 'Not found', 404)
            handler(parts[1:])
        except SignedOut as e:
            self.json(e.status, {'error': str(e), 'signedOut': True})
        except ApiError as e:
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
            with db() as conn:
                has = conn.execute('SELECT EXISTS (SELECT 1 FROM users)').fetchone()[0]
            return self.json(200, {'user': self.session_user(), 'setup': not has, 'canSetup': self.is_local()})
        need(method == 'POST', 'Not found', 404)
        body = self.body()
        user = str(body.get('username') or '').strip().lower()
        ip = self.client_ip()
        if action == 'logout':
            c = SimpleCookie()
            c.load(self.headers.get('Cookie') or '')
            tok = c.get(SESSION_COOKIE)
            if tok and tok.value:
                with db() as conn:
                    conn.execute('DELETE FROM sessions WHERE token_hash = %s', (hashlib.sha256(tok.value.encode()).digest(),))
            return self.send(200, b'{"ok":true}', extra={'Set-Cookie': self.cookie('', 0)})
        if action in ('setup', 'setup/confirm'):
            # only from this Mac, and only before an account exists: nobody else on the network can claim it
            need(self.is_local(), 'Set up the account on the computer running Trajectory Hub (open http://localhost:8642).', 403)
            need(USER_RE.match(user), 'Use 3 to 40 letters, numbers, dots, dashes or @ for the username.')
            with db() as conn:
                need(not conn.execute('SELECT EXISTS (SELECT 1 FROM users)').fetchone()[0], 'An account already exists. Sign in instead.', 409)
                with pending_lock:
                    if action == 'setup':
                        secret = base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')
                        pending_setup.clear()
                        pending_setup[user] = (secret, time.time() + 600)
                        uri = (f'otpauth://totp/{quote(ISSUER)}:{quote(user)}?secret={secret}'
                               f'&issuer={quote(ISSUER)}&algorithm=SHA1&digits=6&period=30')
                        return self.json(200, {'secret': secret, 'uri': uri})
                    secret, exp = pending_setup.get(user, (None, 0))
                    need(secret and exp > time.time(), 'Setup timed out. Start again.', 410)
                    step = totp_check(secret, body.get('code'))
                    need(step, "That code doesn't match. Check the time on your phone is set automatically, and use the newest code.", 401)
                    pending_setup.clear()
                with conn.transaction():
                    conn.execute('INSERT INTO users (username, secret, last_step) VALUES (%s, %s, %s)', (user, secret, step))
                    cookie = self.start_session(conn, user)
            return self.send(200, json.dumps({'ok': True, 'user': user}).encode(), extra={'Set-Cookie': cookie})
        need(action == 'login', 'Not found', 404)
        wait = max(login_limiter.blocked(ip), login_limiter.blocked('u:' + user))
        if wait:
            raise ApiError(429, f'Too many wrong codes. Try again in {int(wait) + 1} s.')
        with db() as conn, conn.transaction():
            row = conn.execute('SELECT secret, last_step FROM users WHERE username = %s FOR UPDATE', (user,)).fetchone()
            step = row and totp_check(row[0], body.get('code'), row[1])
            if not step:
                login_limiter.fail(ip)
                login_limiter.fail('u:' + user)
                time.sleep(0.4)
                raise ApiError(401, 'Wrong username or code.')
            conn.execute('UPDATE users SET last_step = %s WHERE username = %s', (step, user))
            cookie = self.start_session(conn, user)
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
        self.json(201, {'ok': True})

    def erase_vault(self, _):
        with db() as conn, conn.transaction():
            cur = conn.cursor()
            # Without the passphrase (the "forgot passphrase" case) only this Mac itself may erase.
            if not self.is_local():
                self.authorize(cur)
            cur.execute('DELETE FROM documents')
            cur.execute('DELETE FROM vault')
            cur.execute('DELETE FROM mail_queue')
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
                to = b.get('to')
                need(isinstance(to, list) and 0 < len(to) <= 5 and all(isinstance(x, str) and EMAIL_RE.match(x) for x in to), 'Enter valid email addresses')
                cfg, problem = smtp_config()
                need(cfg, problem or 'Email is not set up', 409)
                try:
                    smtp_send(cfg, to, str(b.get('subject') or 'Trajectory Hub test email')[:200], str(b.get('text') or 'Email alerts are working.')[:20000], str(b.get('html') or '')[:100000])
                except Exception as e:  # noqa: BLE001
                    raise ApiError(502, f'The mail server refused: {str(e)[:200]}')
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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--port', type=int, default=8642)
    ap.add_argument('--tls', action='store_true', help='serve HTTPS on all interfaces using .certs/cert.pem')
    ap.add_argument('--reset-login', action='store_true', help='delete the sign-in account and all sessions, then exit')
    args = ap.parse_args()
    if args.reset_login:
        ensure_database()
        with psycopg.connect(DATABASE_URL, connect_timeout=5) as conn:
            n = conn.execute('DELETE FROM users').rowcount
        print(f'Removed {n} sign-in account(s). Open http://localhost:{args.port}/login on this Mac to set one up again.')
        return
    Handler.secure_cookies = args.tls
    try:
        ensure_database()
        schema_ready.set()
    except psycopg.OperationalError as e:
        print(f'WARNING: PostgreSQL is not reachable ({str(e).splitlines()[0]}).\n'
              f'         Start Postgres.app (or set DATABASE_URL). The site will connect once it is up.', flush=True)
    host = '' if args.tls else '127.0.0.1'
    httpd = ThreadingHTTPServer((host, args.port), Handler)
    scheme, name = 'http', 'localhost'
    if args.tls:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(os.path.join(ROOT, '.certs', 'cert.pem'), os.path.join(ROOT, '.certs', 'key.pem'))
        httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
        scheme, name = 'https', os.uname().nodename
    safe = psycopg.conninfo.conninfo_to_dict(DATABASE_URL)
    safe.pop('password', None)
    print(f'Trajectory Hub on {scheme}://{name}:{args.port}/  (PostgreSQL: {safe.get("host", "localhost")}/{safe.get("dbname")})', flush=True)
    threading.Thread(target=mail_worker, daemon=True, name='mail').start()
    httpd.serve_forever()


if __name__ == '__main__':
    main()
