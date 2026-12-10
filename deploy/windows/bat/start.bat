@echo off
rem Trajectory Hub: start the server
setlocal
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo This needs administrator rights. Right-click start.bat and choose "Run as administrator".
  goto end
)
if not exist ".venv\Scripts\python.exe" (
  echo Not installed yet. Run 1-install.bat first ^(right-click, Run as administrator^).
  goto end
)
".venv\Scripts\python.exe" tools\th_setup.py start
:end
echo.
pause
