"""Assemble the Windows deployment package in prod_deploy/ from the current source.

    .venv/bin/python deploy/build_prod.py [--no-wheels] [--python 3.13]

Run it again after changing the app; it rebuilds prod_deploy/ from scratch (only a folder it
built itself; anything else is left alone). The wheels/ folder holds the Python packages for
64-bit Windows, so the PC can install without internet.
"""
import argparse
import datetime as dt
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'prod_deploy')
MARK = os.path.join(OUT, 'VERSION.txt')
WIN = os.path.join(ROOT, 'deploy', 'windows')
PACKAGES = ['psycopg[binary]', 'cryptography', 'tzdata']


def crlf(src, dst):
    with open(src, encoding='utf-8') as f:
        text = f.read().replace('\r\n', '\n').replace('\n', '\r\n')
    with open(dst, 'w', encoding='utf-8', newline='') as f:
        f.write(text)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--no-wheels', action='store_true', help="don't download the Windows Python packages")
    ap.add_argument('--python', default='3.13', help='Python version the wheels are for (default 3.13)')
    a = ap.parse_args()

    if os.path.exists(OUT):
        if not os.path.exists(MARK):
            sys.exit(f'{OUT} exists but was not built by this script; not touching it.')
        shutil.rmtree(OUT)
    os.makedirs(os.path.join(OUT, 'app'))

    # the app: exactly the files server.py serves, plus server.py and the README
    sys.path.insert(0, ROOT)
    import server   # noqa: E402  (reads the lists of served files)
    files = sorted(set(server.STATIC.values()) | set(server.PORTFOLIO_STATIC.values()) | {'server.py', 'README.md'})
    for rel in files:
        dst = os.path.join(OUT, 'app', rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, rel), dst)

    os.makedirs(os.path.join(OUT, 'tools'))
    shutil.copy2(os.path.join(WIN, 'th_setup.py'), os.path.join(OUT, 'tools'))
    shutil.copy2(os.path.join(ROOT, 'deploy', 'make_cert.py'), os.path.join(OUT, 'tools'))
    os.makedirs(os.path.join(OUT, 'mac'))
    shutil.copy2(os.path.join(ROOT, 'deploy', 'export-data.sh'), os.path.join(OUT, 'mac'))
    os.makedirs(os.path.join(OUT, 'import'))
    with open(os.path.join(OUT, 'import', 'PUT-DUMP-FILES-HERE.txt'), 'w', newline='\r\n') as f:
        f.write('Put trajectoryhub.dump and trajectoryhub_india.dump (from mac/export-data.sh) here,\n'
                'then right-click 2-import-data.bat > Run as administrator. Delete them afterwards.\n')
    for name in os.listdir(os.path.join(WIN, 'bat')):
        crlf(os.path.join(WIN, 'bat', name), os.path.join(OUT, name))     # Windows batch files need CRLF
    crlf(os.path.join(WIN, 'README.txt'), os.path.join(OUT, 'README.txt'))

    if not a.no_wheels:
        print(f'Downloading Python packages for Windows (64-bit, Python {a.python})...')
        r = subprocess.run([sys.executable, '-m', 'pip', 'download', '--disable-pip-version-check', '--only-binary=:all:',
                            '--platform', 'win_amd64', '--python-version', a.python, '--implementation', 'cp',
                            '-d', os.path.join(OUT, 'wheels')] + PACKAGES, capture_output=True, text=True)
        if r.returncode:
            sys.exit('Downloading the packages failed:\n' + r.stdout + r.stderr)

    commit = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    dirty = subprocess.run(['git', 'status', '--porcelain'], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    with open(MARK, 'w', newline='\r\n') as f:
        f.write(f'Trajectory Hub deployment package\nBuilt {dt.datetime.now():%Y-%m-%d %H:%M} from commit {commit or "?"}'
                f'{" plus uncommitted changes" if dirty else ""}\nWheels for Python {a.python}, 64-bit Windows\n')
    n = sum(len(fs) for _, _, fs in os.walk(OUT))
    print(f'Built {OUT} ({n} files)')


if __name__ == '__main__':
    main()
