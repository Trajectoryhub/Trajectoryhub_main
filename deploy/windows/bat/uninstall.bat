@echo off
rem Trajectory Hub: stop starting with Windows; remove the firewall rule and certificate (keeps your data)
setlocal
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo This needs administrator rights. Right-click uninstall.bat and choose "Run as administrator".
  goto end
)
if not exist ".venv\Scripts\python.exe" (
  echo Not installed yet. Run 1-install.bat first ^(right-click, Run as administrator^).
  goto end
)
".venv\Scripts\python.exe" tools\th_setup.py uninstall
:end
echo.
pause
