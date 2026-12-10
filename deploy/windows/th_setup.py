"""Trajectory Hub: set up and look after the server on Windows. No PowerShell needed.

The .bat files next to this package's README call these for you:
  python tools\\th_setup.py install [--port 8643] [--pg-bin DIR] [--no-service] [--no-backup] [--no-trust]
  python tools\\th_setup.py import FOLDER       load databases exported from the old computer
  python tools\\th_setup.py start | stop | status | backup | run | uninstall

It only uses tools that come with Windows (schtasks, netsh, certutil, icacls, taskkill) and
PostgreSQL's own programs (psql, pg_dump, pg_restore).
"""
import argparse
import contextlib
import datetime as dt
import getpass
import glob
import hashlib
import json
import os
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from xml.sax.saxutils import escape

WIN = os.name == 'nt'
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))     # the prod_deploy folder
APP = os.path.join(BASE, 'app')
TOOLS = os.path.join(BASE, 'tools')
CERTS = os.path.join(BASE, 'certs')
LOGS = os.path.join(BASE, 'logs')
BACKUPS = os.path.join(BASE, 'backups')
WHEELS = os.path.join(BASE, 'wheels')
VENV = os.path.join(BASE, '.venv')
VENV_PY = os.path.join(VENV, 'Scripts', 'python.exe') if WIN else os.path.join(VENV, 'bin', 'python')
CONFIG = os.path.join(BASE, 'config.json')
RUN_CMD = os.path.join(BASE, 'run-server.cmd')
PIDFILE = os.path.join(LOGS, 'server.pid')
TASK, BACKUP_TASK = 'Trajectory Hub', 'Trajectory Hub backup'
DBS = os.environ.get('TH_DBS', 'trajectoryhub,trajectoryhub_india').split(',')
PACKAGES = ['psycopg[binary]', 'cryptography', 'tzdata']


class Fail(Exception):
    pass


def say(m=''):
    print(m, flush=True)


def step(m):
    print(f'\n== {m}', flush=True)


def run(cmd, env=None, cwd=None):
    """Run a program; returns (exit code, combined output)."""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', env=env, cwd=cwd)
    except FileNotFoundError:
        return 127, f'{cmd[0]} not found'
    return r.returncode, (r.stdout + r.stderr).strip()


def load_config():
    try:
        with open(CONFIG, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_config(cfg):
    with open(CONFIG, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, indent=2)


def need_admin():
    if WIN:
        import ctypes
        if not ctypes.windll.shell32.IsUserAnAdmin():
            raise Fail('This needs administrator rights: right-click the .bat file and choose "Run as administrator".')


def need_installed(cfg):
    if not cfg or not os.path.exists(VENV_PY):
        raise Fail('Not installed yet. Run 1-install.bat first (as administrator).')


def default_pgpass():
    if WIN:
        return os.path.join(os.environ.get('APPDATA', os.path.expanduser('~')), 'postgresql', 'pgpass.conf')
    return os.path.expanduser('~/.pgpass')


def pg_env(cfg):
    env = dict(os.environ)
    env['PGPASSFILE'] = cfg.get('pgpass') or default_pgpass()
    return env


def find_pg_bin(given=''):
    if given:
        return given
    exe = 'psql.exe' if WIN else 'psql'
    pats = [r'C:\Program Files\PostgreSQL\*\bin', r'C:\Program Files (x86)\PostgreSQL\*\bin'] if WIN else ['/Library/PostgreSQL/*/bin']
    found = [d for p in pats for d in glob.glob(p) if os.path.exists(os.path.join(d, exe))]

    def major(d):
        name = os.path.basename(os.path.dirname(d))
        digits = ''.join(ch for ch in name.split('.')[0] if ch.isdigit())
        return int(digits or 0)
    if found:
        return max(found, key=major)
    w = shutil.which(exe)
    return os.path.dirname(w) if w else ''


def pg(cfg, prog):
    return os.path.join(cfg['pg_bin'], prog + ('.exe' if WIN else ''))


def psql(cfg, sql, db='postgres'):
    return run([pg(cfg, 'psql'), '-h', 'localhost', '-U', 'postgres', '-w', '-d', db, '-tAc', sql], env=pg_env(cfg))


def lan_addresses():
    ips = set()
    with contextlib.suppress(OSError):
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as u:
        u.connect(('192.0.2.1', 9))     # picks the outgoing interface; nothing is sent
        ips.add(u.getsockname()[0])
    return sorted(ip for ip in ips if not ip.startswith(('127.', '169.254.')))


def port_open(port, wait=0):
    end = time.time() + wait
    while True:
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=1):
                return True
        except OSError:
            if time.time() >= end:
                return False
            time.sleep(1)


def log_tail(n=20):
    p = os.path.join(LOGS, 'server.log')
    if not os.path.exists(p):
        return '(no log yet)'
    with open(p, encoding='utf-8', errors='replace') as f:
        return ''.join(f.readlines()[-n:])


def urls(port):
    sfx = '' if port == 443 else f':{port}'
    say(f'  On this PC:          https://localhost{sfx}')
    say(f'  From other devices:  https://{socket.gethostname().lower()}{sfx}')
    for ip in lan_addresses():
        say(f'                       https://{ip}{sfx}')


def ca_thumbprint():
    p = os.path.join(CERTS, 'ca.crt')
    if not os.path.exists(p):
        return None
    with open(p, encoding='ascii') as f:
        return hashlib.sha1(ssl.PEM_cert_to_DER_cert(f.read())).hexdigest()


def restrict(path, user, folder=False):
    """Only you, SYSTEM and administrators can read it (Windows ACLs; SIDs work in any language)."""
    if not WIN:
        os.chmod(path, 0o700 if folder else 0o600)
        return
    inh = '(OI)(CI)' if folder else ''
    run(['icacls', path, '/inheritance:r', '/grant:r', f'{user}:{inh}F', '/grant:r', f'*S-1-5-18:{inh}F', '/grant:r', f'*S-1-5-32-544:{inh}F'] + (['/T'] if folder else []))


def task_xml(user, command, arguments, trigger, description, restart=True):
    """A Task Scheduler definition: runs as `user` whether or not anyone is signed in (S4U, no
    stored password), with no time limit, on battery too."""
    restart_xml = '<RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>' if restart else ''
    return f'''<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>{escape(description)}</Description></RegistrationInfo>
  <Triggers>{trigger}</Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{escape(user)}</UserId>
      <LogonType>S4U</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    {restart_xml}
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{escape(command)}</Command>
      <Arguments>{escape(arguments)}</Arguments>
      <WorkingDirectory>{escape(BASE)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
'''


def register_task(name, xml):
    fd, path = tempfile.mkstemp(suffix='.xml')
    os.close(fd)
    try:
        with open(path, 'w', encoding='utf-16') as f:
            f.write(xml)
        code, out = run(['schtasks', '/Create', '/TN', name, '/XML', path, '/F'])
        if code:
            raise Fail(f'Could not create the scheduled task "{name}": {out}')
    finally:
        os.remove(path)


def run_cmd_text(cfg):
    py = VENV_PY
    return '\r\n'.join([
        '@echo off',
        'rem Starts Trajectory Hub and restarts it if it stops. Written by tools\\th_setup.py: run 1-install.bat again instead of editing this.',
        'chcp 65001 >nul',
        f'cd /d "{BASE}"',
        f'set "PGPASSFILE={cfg["pgpass"]}"',
        f'set "TRAJECTORYHUB_SMTP={cfg["smtp"]}"',
        'set PYTHONUTF8=1',
        'set PYTHONUNBUFFERED=1',
        ':loop',
        'if exist "logs\\server.log" for %%A in ("logs\\server.log") do if %%~zA GTR 20000000 move /y "logs\\server.log" "logs\\server.old.log" >nul',
        'echo [%date% %time%] starting>>"logs\\server.log"',
        f'"{py}" app\\server.py --tls --port {cfg["port"]} --certs "{CERTS}" --pidfile "{PIDFILE}" >>"logs\\server.log" 2>&1',
        'echo [%date% %time%] server stopped (exit code %errorlevel%), restarting in 10 seconds>>"logs\\server.log"',
        'ping -n 11 127.0.0.1 >nul',
        'goto loop',
        '',
    ])


# ---------------------------------------------------------------- commands
def cmd_install(a):
    if not WIN:
        raise Fail('install is for Windows. (On a Mac or Linux, see the project README.)')
    need_admin()
    if not os.path.exists(os.path.join(APP, 'server.py')):
        raise Fail(f'app\\server.py not found in {BASE}. Copy the whole prod_deploy folder.')
    cfg = load_config()
    user = run(['whoami'])[1].strip()
    cfg.update(port=a.port or cfg.get('port', 8643), user=user,
               smtp=os.path.join(os.path.expanduser('~'), '.trajectoryhub', 'smtp.json'))

    step('1/6  Python packages')
    if sys.version_info < (3, 10):
        raise Fail('Python 3.10 or newer is needed (3.13 recommended).')
    if not os.path.exists(VENV_PY):
        code, out = run([sys.executable, '-m', 'venv', VENV])
        if code:
            raise Fail('Could not create .venv:\n' + out)
    pip = [VENV_PY, '-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade']
    code, out = (run(pip + ['--no-index', '--find-links', WHEELS] + PACKAGES) if os.path.isdir(WHEELS) else (1, ''))
    if code:
        say('Installing from the internet...')
        code, out = run(pip + ['--prefer-binary'] + PACKAGES)
        if code:
            raise Fail('Installing the Python packages failed:\n' + out)
    say('Python packages ready.')

    step('2/6  PostgreSQL')
    cfg['pg_bin'] = find_pg_bin(a.pg_bin or cfg.get('pg_bin', ''))
    if not cfg['pg_bin'] or not os.path.exists(pg(cfg, 'psql')):
        raise Fail('PostgreSQL not found. Install it from https://www.postgresql.org/download/windows/ '
                   '(same major version as the old computer, or newer), or pass --pg-bin "C:\\...\\PostgreSQL\\19\\bin".')
    say(f'Using {cfg["pg_bin"]}')
    cfg['pgpass'] = cfg.get('pgpass') or default_pgpass()
    for _ in range(3):
        if not os.path.exists(cfg['pgpass']):
            pw = getpass.getpass('Password of the PostgreSQL "postgres" user (typing is hidden): ')
            os.makedirs(os.path.dirname(cfg['pgpass']), exist_ok=True)
            with open(cfg['pgpass'], 'w', encoding='utf-8', newline='\n') as f:
                f.write('localhost:5432:*:postgres:' + pw.replace('\\', '\\\\').replace(':', '\\:') + '\n')
            pw = None
            restrict(cfg['pgpass'], user)
        code, out = psql(cfg, 'SELECT 1')
        if code == 0:
            say('Signed in to PostgreSQL.')
            break
        say(f'PostgreSQL refused the login: {out}')
        os.remove(cfg['pgpass'])
    else:
        raise Fail('Could not sign in to PostgreSQL as "postgres". Check the password and that the PostgreSQL service is running (services.msc).')

    step('3/6  HTTPS certificate')
    code, out = run([VENV_PY, os.path.join(TOOLS, 'make_cert.py'), '--out', CERTS])
    say(out)
    if code:
        raise Fail('Making the certificate failed.')
    restrict(CERTS, user, folder=True)
    if not a.no_trust:
        code, out = run(['certutil', '-addstore', '-f', 'Root', os.path.join(CERTS, 'ca.crt')])
        say('This PC now trusts the certificate.' if code == 0 else f'Could not add the certificate to this PC: {out}')

    step('4/6  Windows Firewall')
    run(['netsh', 'advfirewall', 'firewall', 'delete', 'rule', f'name={TASK}'])
    code, out = run(['netsh', 'advfirewall', 'firewall', 'add', 'rule', f'name={TASK}', 'dir=in', 'action=allow',
                     'protocol=TCP', f'localport={cfg["port"]}', 'profile=private,domain'])
    if code:
        raise Fail('Could not add the firewall rule: ' + out)
    say(f'Port {cfg["port"]} is open to private (home/work) networks, not public Wi-Fi.')
    say('Make sure this PC\'s network is set to Private: Settings > Network & internet > your network > Network profile type.')

    os.makedirs(LOGS, exist_ok=True)
    os.makedirs(BACKUPS, exist_ok=True)
    restrict(BACKUPS, user, folder=True)
    with open(RUN_CMD, 'w', encoding='utf-8', newline='') as f:
        f.write(run_cmd_text(cfg))
    save_config(cfg)

    step('5/6  Start at boot')
    if a.no_service:
        say('Skipped (--no-service). Start it with run-in-window.bat when you need it.')
    else:
        stop_server(quiet=True)
        register_task(TASK, task_xml(user, 'cmd.exe', f'/c "{RUN_CMD}"', '<BootTrigger><Enabled>true</Enabled></BootTrigger>',
                                     'Trajectory Hub web server (HTTPS for the local network)'))
        run(['schtasks', '/Run', '/TN', TASK])
        if not port_open(cfg['port'], wait=40):
            raise Fail('The server did not start. Last lines of logs\\server.log:\n' + log_tail())
        say('Running, and starts by itself whenever this PC starts (even before anyone signs in).')

    step('6/6  Nightly backup')
    if a.no_backup:
        say('Skipped (--no-backup).')
    else:
        start = dt.date.today().isoformat() + 'T02:30:00'
        register_task(BACKUP_TASK, task_xml(user, VENV_PY, f'"{os.path.join(TOOLS, "th_setup.py")}" backup',
                                            f'<CalendarTrigger><StartBoundary>{start}</StartBoundary><Enabled>true</Enabled>'
                                            '<ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>',
                                            'Trajectory Hub: nightly copy of both databases', restart=False))
        say(f'Both databases are copied to {BACKUPS} every night at 2:30 (kept {cfg.get("keep_days", 14)} days).')

    step('Done')
    urls(cfg['port'])
    say('\nNew installation? Open https://localhost' + ('' if cfg['port'] == 443 else f':{cfg["port"]}') + ' on THIS PC to set up the first sign-in account.')
    say('Moving from another computer? Run 2-import-data.bat now.')
    say('On each phone or computer, open https://<address>/ca.crt once and trust it (see README.txt).')


def stop_server(quiet=False):
    if WIN:
        run(['schtasks', '/End', '/TN', TASK])
    with contextlib.suppress(OSError, ValueError):
        with open(PIDFILE) as f:
            pid = int(f.read().strip())
        if WIN:
            run(['taskkill', '/PID', str(pid), '/F', '/T'])
        else:
            os.kill(pid, 15)
        os.remove(PIDFILE)
    if not quiet:
        say('Stopped.')


def cmd_stop(a):
    need_admin()
    stop_server()


def cmd_start(a):
    need_admin()
    cfg = load_config()
    need_installed(cfg)
    code, out = run(['schtasks', '/Run', '/TN', TASK])
    if code:
        raise Fail(f'Could not start the task: {out}\n(If you installed with --no-service, use run-in-window.bat.)')
    if port_open(cfg['port'], wait=40):
        say('Running.')
        urls(cfg['port'])
    else:
        raise Fail('It did not start. Last lines of logs\\server.log:\n' + log_tail())


def cmd_status(a):
    cfg = load_config()
    need_installed(cfg)
    if WIN:
        code, out = run(['schtasks', '/Query', '/TN', TASK, '/FO', 'LIST'])
        say(out if code == 0 else 'The start-at-boot task is not set up (installed with --no-service?).')
    up = port_open(cfg['port'])
    say(f'\nServer answering on port {cfg["port"]}: {"yes" if up else "NO"}')
    if up:
        urls(cfg['port'])
    backups = sorted(glob.glob(os.path.join(BACKUPS, '*.dump')))
    say(f'\nBackups: {len(backups)}' + (f', newest {os.path.basename(backups[-1])}' if backups else ''))
    say('\nLast lines of logs\\server.log:\n' + log_tail(15))


def cmd_run(a):
    """Run in this window instead of in the background (an alternative to the scheduled task)."""
    cfg = load_config()
    need_installed(cfg)
    env = pg_env(cfg)
    env.update(TRAJECTORYHUB_SMTP=cfg['smtp'], PYTHONUTF8='1', PYTHONUNBUFFERED='1')
    say('Trajectory Hub is running in this window. Close the window (or press Ctrl+C) to stop it.')
    urls(cfg['port'])
    os.makedirs(LOGS, exist_ok=True)
    return subprocess.call([VENV_PY, os.path.join(APP, 'server.py'), '--tls', '--port', str(cfg['port']),
                            '--certs', CERTS, '--pidfile', PIDFILE], env=env, cwd=BASE)


def cmd_backup(a):
    cfg = load_config()
    need_installed(cfg)
    os.makedirs(BACKUPS, exist_ok=True)
    os.makedirs(LOGS, exist_ok=True)
    stamp = dt.datetime.now().strftime('%Y-%m-%d_%H%M')
    problems = []
    for db in DBS:
        out_file = os.path.join(BACKUPS, f'{db}-{stamp}.dump')
        code, out = run([pg(cfg, 'pg_dump'), '-h', 'localhost', '-U', 'postgres', '-w', '-Fc', '-f', out_file, db], env=pg_env(cfg))
        if code:
            problems.append(f'{db}: {out}')
        else:
            say(f'Backed up {db} -> {out_file}')
    keep = dt.datetime.now().timestamp() - cfg.get('keep_days', 14) * 86400
    for f in glob.glob(os.path.join(BACKUPS, '*.dump')):
        if os.path.getmtime(f) < keep:
            os.remove(f)
    with open(os.path.join(LOGS, 'backup.log'), 'a', encoding='utf-8') as f:
        f.write(f'{dt.datetime.now():%Y-%m-%d %H:%M} ' + ('; '.join(problems) if problems else 'ok') + '\n')
    if problems:
        raise Fail('Backup failed for ' + '; '.join(problems))


def cmd_import(a):
    need_admin()
    cfg = load_config()
    need_installed(cfg)
    src = os.path.abspath(a.folder)
    for db in DBS:
        if not os.path.exists(os.path.join(src, f'{db}.dump')):
            raise Fail(f'Missing {os.path.join(src, db + ".dump")}')
    code, out = run([pg(cfg, 'pg_restore'), '--version'])
    say(f'Importing with {out}')
    # check everything before changing anything: never replace a database that holds data
    plan = {}
    for db in DBS:
        code, out = psql(cfg, f"SELECT 1 FROM pg_database WHERE datname = '{db}'")
        if code:
            raise Fail("Can't reach PostgreSQL: " + out)
        if out.strip() == '1':
            code, n = psql(cfg, 'SELECT coalesce((SELECT count(*) FROM documents), 0) + coalesce((SELECT count(*) FROM vault), 0) '
                                '+ coalesce((SELECT count(*) FROM users), 0)', db)
            if code:
                raise Fail(f"Database {db} exists here and isn't a Trajectory Hub database. Not touching it.")
            if int(n.strip() or 0) > 0:
                raise Fail(f'Database {db} here already holds data ({n.strip()} rows). Not overwriting it.')
            plan[db] = 'replace-empty'
        else:
            plan[db] = 'create'
    was_running = port_open(cfg['port'])
    stop_server(quiet=True)
    time.sleep(2)
    try:
        for db in DBS:
            if plan[db] == 'replace-empty':
                code, out = psql(cfg, f'DROP DATABASE "{db}" WITH (FORCE)')
                if code:
                    raise Fail(f"Couldn't remove the empty {db} database: {out}")
            code, out = psql(cfg, f'CREATE DATABASE "{db}"')
            if code:
                raise Fail(f"Couldn't create {db}: {out}")
            code, out = run([pg(cfg, 'pg_restore'), '-h', 'localhost', '-U', 'postgres', '-w', '--no-owner', '--no-privileges',
                             '-d', db, os.path.join(src, f'{db}.dump')], env=pg_env(cfg))
            say(f'Imported {db}' if code == 0 else f'pg_restore reported problems for {db}:\n{out}')
    finally:
        if was_running and WIN:
            run(['schtasks', '/Run', '/TN', TASK])
            say('Server started again.' if port_open(cfg['port'], wait=40) else 'The server did not start again; see logs\\server.log.')
    say(f'\nDone. Sign in with your usual username and authenticator code. Then delete {src}: it holds the authenticator keys.')


def cmd_uninstall(a):
    need_admin()
    stop_server(quiet=True)
    for t in (TASK, BACKUP_TASK):
        run(['schtasks', '/Delete', '/TN', t, '/F'])
    run(['netsh', 'advfirewall', 'firewall', 'delete', 'rule', f'name={TASK}'])
    tp = ca_thumbprint()
    if tp:
        run(['certutil', '-delstore', 'Root', tp])
    with contextlib.suppress(OSError):
        os.remove(RUN_CMD)
    say('Trajectory Hub no longer starts with Windows; the firewall rule and trusted certificate are removed.')
    say('Your databases, backups and this folder were kept.')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    i = sub.add_parser('install')
    i.add_argument('--port', type=int, default=0, help='HTTPS port (default 8643; 443 leaves it out of the address)')
    i.add_argument('--pg-bin', default='', help="PostgreSQL's bin folder, if not found automatically")
    i.add_argument('--no-service', action='store_true', help="don't start at boot (use run-in-window.bat instead)")
    i.add_argument('--no-backup', action='store_true', help="don't set up the nightly backup")
    i.add_argument('--no-trust', action='store_true', help="don't trust the certificate on this PC")
    im = sub.add_parser('import')
    im.add_argument('folder')
    for c in ('start', 'stop', 'status', 'backup', 'run', 'uninstall'):
        sub.add_parser(c)
    a = ap.parse_args()
    try:
        return {'install': cmd_install, 'import': cmd_import, 'start': cmd_start, 'stop': cmd_stop, 'status': cmd_status,
                'backup': cmd_backup, 'run': cmd_run, 'uninstall': cmd_uninstall}[a.cmd](a) or 0
    except Fail as e:
        say(f'\nPROBLEM: {e}')
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == '__main__':
    sys.exit(main())
