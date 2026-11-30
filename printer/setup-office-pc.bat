@echo off
rem One-time setup for the receipt printer bridge on the office PC. Double-click this file.
cd /d "%~dp0"
echo === 1/4 Python ===
where python >nul 2>nul
if errorlevel 1 (
  echo Installing Python for this user...
  winget install --id Python.Python.3.12 -e --scope user --accept-package-agreements --accept-source-agreements --silent
  set "PATH=%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%PATH%"
)
python --version || (echo Python is not available. Install it from python.org ^(tick Add to PATH^) and run this file again. & pause & exit /b 1)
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
