@echo off
rem Trajectory Hub: load the databases exported from the old computer
setlocal
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo This needs administrator rights. Right-click 2-import-data.bat and choose "Run as administrator".
  goto end
)
if not exist ".venv\Scripts\python.exe" (
  echo Not installed yet. Run 1-install.bat first ^(right-click, Run as administrator^).
  goto end
)
set "SRC=%~1"
if not defined SRC set "SRC=%~dp0import"
if not exist "%SRC%\trajectoryhub.dump" (
  echo Put trajectoryhub.dump and trajectoryhub_india.dump in the "import" folder here,
  echo or drag the folder that holds them onto 2-import-data.bat.
  goto end
)
".venv\Scripts\python.exe" tools\th_setup.py import "%SRC%"
:end
echo.
pause
