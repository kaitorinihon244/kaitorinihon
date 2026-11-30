@echo off
rem One-time setup for the receipt printer bridge on the office PC. Double-click this file.
cd /d "%~dp0"
set "PYDIR=%LOCALAPPDATA%\Programs\Python\Python312"
echo === 1/4 Python ===
python --version >nul 2>nul
if errorlevel 1 (
  if exist "%PYDIR%\python.exe" goto :havepy
  echo Python is missing. Installing Python 3.12 for this user ^(about 25 MB^)...
  winget install --id Python.Python.3.12 -e --scope user --accept-package-agreements --accept-source-agreements --silent
)
:havepy
if exist "%PYDIR%\python.exe" set "PATH=%PYDIR%;%PYDIR%\Scripts;%PATH%"
python --version
if errorlevel 1 (
  echo.
  echo Python could not be installed automatically.
  echo Install it by hand: open https://www.python.org/downloads/ , download Python 3.12, run it and TICK "Add python.exe to PATH", then run this file again.
  pause
  exit /b 1
)
echo === 2/4 Libraries ===
python -m pip install --quiet -r requirements.txt
echo === 3/4 Settings file ===
if not exist config.json copy config.example.json config.json >nul
echo Opening config.json: put the print key after "key" and the printer address after "printer", then save and close.
notepad config.json
echo === 4/4 Layout check (no printer needed) ===
python brother_bridge.py --preview
if exist preview.png start preview.png
echo.
echo Next: run  python brother_bridge.py --test  to print a test receipt, then double-click start.bat and autostart.bat.
pause
