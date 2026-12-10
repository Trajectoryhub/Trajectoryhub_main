@echo off
rem Trajectory Hub: run the server in this window instead of in the background (close the window to stop it)
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Not installed yet. Run 1-install.bat first ^(right-click, Run as administrator^).
  goto end
)
".venv\Scripts\python.exe" tools\th_setup.py run
:end
echo.
pause
