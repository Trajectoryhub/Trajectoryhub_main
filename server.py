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

Database: DATABASE_URL (default postgresql://postgres@localhost:5432/trajectoryhub). The
password comes from ~/.pgpass (never from this file). The database
is created on first run if it doesn't exist.
"""
import argparse
import hashlib
import hmac
import json
import os
import re
import ssl
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
from psycopg import sql

ROOT = os.path.dirname(os.path.abspath(__file__))
DATABASE_URL = os.environ.get('DATABASE_URL', 'postgresql://postgres@localhost:5432/trajectoryhub')
STATIC = {'/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/styles.css': 'styles.css'}
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'}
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


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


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
            handler = {
                ('GET', 'vault'): self.get_vault, ('POST', 'vault'): self.create_vault, ('DELETE', 'vault'): self.erase_vault,
                ('GET', 'data'): self.get_data, ('PUT', 'docs'): self.put_docs, ('POST', 'delete'): self.delete_docs,
                ('POST', 'replace'): self.replace_all,
            }.get(route)
            need(handler, 'Not found', 404)
            handler(parts[1:])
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
    args = ap.parse_args()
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
    httpd.serve_forever()


if __name__ == '__main__':
    main()
