@echo off
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%PATH%"
:loop
python brother_bridge.py
echo The bridge stopped. Restarting in 10 seconds...
timeout /t 10 /nobreak >nul
goto loop
