TRAJECTORY HUB - DEPLOYMENT PACKAGE FOR WINDOWS
================================================

This folder is everything needed to run Trajectory Hub on a Windows PC so that every phone,
tablet and computer on your home network can use it at https://<pc-name>:8643.
No PowerShell is needed: setup uses double-click .bat files, Python and tools built into Windows.

WHAT'S IN THIS FOLDER
  1-install.bat        set everything up (right-click > Run as administrator)
  2-import-data.bat    load your data exported from the old computer (Run as administrator)
  status.bat           is it running? addresses, backups, latest log lines
  start.bat / stop.bat start or stop the server (Run as administrator)
  backup-now.bat       copy both databases to the "backups" folder now
  run-in-window.bat    run the server in a window instead of in the background (Option B)
  uninstall.bat        stop starting with Windows (keeps your data) (Run as administrator)
  app\                 the web site and server (server.py)
  tools\               th_setup.py (does the work for the .bat files), make_cert.py
  wheels\              Python packages for Windows, so installing works without internet
  mac\export-data.sh   run on the Mac to export your data
  Created by the installer: .venv\, certs\, logs\, backups\, config.json, run-server.cmd


STEP 0 - ON THE MAC: EXPORT YOUR DATA (skip if starting fresh)
---------------------------------------------------------------
In Terminal, in this folder:
    bash mac/export-data.sh
That writes trajectoryhub.dump and trajectoryhub_india.dump to Desktop/trajectoryhub-export.
They hold your sign-in accounts (your authenticator keeps working), both encrypted vaults
(same passphrases), the sign-in log and settings. Move them on a USB stick or private share,
never by email. If you use email alerts, also copy ~/.trajectoryhub/smtp.json.


STEP 1 - ON THE WINDOWS PC: INSTALL THE PREREQUISITES
-----------------------------------------------------
a) Python 3.13 (64-bit): https://www.python.org/downloads/windows/
   On the first screen tick "Add python.exe to PATH", then Install Now.
b) PostgreSQL: https://www.postgresql.org/download/windows/ (the EDB installer).
   Use the SAME MAJOR VERSION AS THE MAC OR NEWER (the Mac has PostgreSQL 19).
   Keep port 5432 and remember the password you choose for the "postgres" user.
   You don't need Stack Builder at the end.


STEP 2 - COPY THIS FOLDER TO THE PC
-----------------------------------
For example to C:\TrajectoryHub (a short path without spaces is easiest).
If you exported data, put the two .dump files in C:\TrajectoryHub\import\
If you use email alerts, put smtp.json in C:\Users\<you>\.trajectoryhub\


STEP 3 - INSTALL (OPTION A, RECOMMENDED)
----------------------------------------
Sign in to Windows as the account that should own the server.
Right-click 1-install.bat > Run as administrator. It asks once for the PostgreSQL password
(typing is hidden), then:
  - installs the Python packages into .venv
  - stores the PostgreSQL password in %APPDATA%\postgresql\pgpass.conf (only you can read it)
  - makes the HTTPS certificate (certs\) and trusts it on this PC
  - opens port 8643 in Windows Firewall for private networks only
  - creates the scheduled task "Trajectory Hub": starts the server at boot, even before
    anyone signs in, and restarts it if it stops (log: logs\server.log)
  - creates "Trajectory Hub backup": both databases copied to backups\ nightly, kept 14 days
At the end it prints the addresses to use. You can run it again at any time, for example
after the PC's IP address changes.

Then:
  - Moving data:   right-click 2-import-data.bat > Run as administrator.
                   It refuses to overwrite a database that already holds data.
                   Afterwards STOP THE SERVER ON THE MAC (so alert emails aren't sent twice)
                   and delete the .dump files.
  - Fresh start:   open https://localhost:8643 ON THIS PC and set up the first account
                   (for safety, setup only works on the PC itself).


STEP 4 - USE IT FROM OTHER DEVICES
----------------------------------
  - Set the PC's network to Private: Settings > Network & internet > (your network) >
    Network profile type > Private. On "Public" networks the firewall blocks other devices.
  - Open https://<pc-name>:8643 or https://<pc-ip>:8643 (status.bat shows both).
  - Give the PC a fixed address: in your router, reserve its IP (DHCP reservation).
  - Keep it awake: Settings > System > Power > "When plugged in, put my device to sleep after"
    > Never.
  - Don't forward the port on your router: this is for your home network only.

Stop the certificate warning on each device (once): open https://<pc-ip>:8643/ca.crt
(accept the warning this one time), then:
  - Windows: open the file > Install Certificate > Local Machine > "Place all certificates in
    the following store" > Browse > Trusted Root Certification Authorities > Finish.
  - Mac: open the file (Keychain Access) > double-click "Trajectory Hub local CA" > Trust >
    When using this certificate: Always Trust.
  - iPhone/iPad: Settings > Profile Downloaded > Install; then Settings > General > About >
    Certificate Trust Settings > turn on "Trajectory Hub local CA".
  - Android: Settings > Security > Encryption & credentials > Install a certificate >
    CA certificate > choose the file.


ALTERNATIVE OPTIONS
===================

OPTION B - NO BACKGROUND SERVICE (if the scheduled task doesn't work on your PC)
  Open Command Prompt as administrator (Start > type cmd > right-click > Run as administrator):
      cd /d C:\TrajectoryHub
      py tools\th_setup.py install --no-service
  (use "python" instead of "py" if py isn't found). Then double-click run-in-window.bat
  whenever you want the site available; it runs while that window stays open. To start it
  when you sign in: press Win+R, type shell:startup, and put a shortcut to
  run-in-window.bat in that folder.

OPTION C - EVERY STEP BY HAND (if the .bat files fail)
  In Command Prompt as administrator, from C:\TrajectoryHub:
   1. py -m venv .venv
      .venv\Scripts\python -m pip install --no-index --find-links wheels "psycopg[binary]" cryptography tzdata
      (without --no-index --find-links wheels if that fails, to install from the internet)
   2. Create %APPDATA%\postgresql\pgpass.conf in Notepad with one line:
          localhost:5432:*:postgres:YOUR_POSTGRES_PASSWORD
      (put a \ before any : or \ in the password)
   3. .venv\Scripts\python tools\make_cert.py --out certs
      Trust it: double-click certs\ca.crt > Install Certificate > Local Machine >
      Trusted Root Certification Authorities.
   4. Firewall: Windows Security > Firewall & network protection > Advanced settings >
      Inbound Rules > New Rule > Port > TCP 8643 > Allow > Private (and Domain) >
      name "Trajectory Hub".
   5. Run it:
          .venv\Scripts\python app\server.py --tls --port 8643 --certs certs
   6. Start at boot (optional): Task Scheduler > Create Task: "Run whether user is logged on
      or not" + "Do not store password"; Trigger: At startup; Action: Start a program:
      C:\TrajectoryHub\.venv\Scripts\python.exe, arguments:
          app\server.py --tls --port 8643 --certs certs
      Start in: C:\TrajectoryHub. Settings: untick "Stop the task if it runs longer than",
      tick "If the task fails, restart every 1 minute".
      (If email alerts are used, the task also needs TRAJECTORYHUB_SMTP; Option A sets that up.)
   7. Import data: in Command Prompt, with PostgreSQL's bin folder, for each database:
          "C:\Program Files\PostgreSQL\19\bin\createdb" -U postgres trajectoryhub
          "C:\Program Files\PostgreSQL\19\bin\pg_restore" -U postgres --no-owner -d trajectoryhub import\trajectoryhub.dump
      and the same for trajectoryhub_india. Do this BEFORE the server's first start, or
      the server will already have created empty databases (drop them first).

OPTION D - OTHER HOSTS
  The same app runs on a Mac or a Linux machine (see README.md in app\: "Run it",
  "By machine name" and the production notes). On Linux, systemd and Caddy replace the
  Windows scheduled task and certificate.


EVERYDAY
========
  - Updating to a new version: run stop.bat, replace the app\ folder with the new one, run
    start.bat. Your data, certificate and settings are outside app\ and stay.
  - Restoring a backup: copy the two newest .dump files from backups\ into a folder, rename
    them trajectoryhub.dump and trajectoryhub_india.dump, and import them into empty
    databases (2-import-data.bat refuses to overwrite data, by design).
  - The backups and pgpass.conf hold the authenticator keys and database password: keep this
    folder private and copy backups off the PC now and then.
  - Problems: run status.bat and look at logs\server.log.
