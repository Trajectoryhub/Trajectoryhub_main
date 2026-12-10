@echo off
rem Trajectory Hub: is it running? addresses, backups and the latest log lines
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Not installed yet. Run 1-install.bat first ^(right-click, Run as administrator^).
  goto end
)
".venv\Scripts\python.exe" tools\th_setup.py status
:end
echo.
pause
