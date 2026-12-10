@echo off
rem Trajectory Hub: install on this PC. Right-click > Run as administrator.
setlocal
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 goto notadmin
call :findpy
if not defined PY goto nopy
%PY% tools\th_setup.py install %*
goto end
:notadmin
echo.
echo This needs administrator rights.
echo Right-click 1-install.bat and choose "Run as administrator".
goto end
:nopy
echo.
echo Python 3.10 or newer was not found.
echo Install Python 3.13 from https://www.python.org/downloads/windows/
echo and tick "Add python.exe to PATH" on the first screen. Then run this again.
goto end
:findpy
set "PY="
py -3.13 -c "import sys" >nul 2>&1 && set "PY=py -3.13" && exit /b
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1 && set "PY=py -3" && exit /b
python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1 && set "PY=python" && exit /b
exit /b
:end
echo.
pause
