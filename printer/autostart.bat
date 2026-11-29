@echo off
rem Starts the bridge automatically when this Windows user signs in.
schtasks /create /tn "KaitoriReceiptBridge" /tr "\"%~dp0start.bat\"" /sc onlogon /rl limited /f
echo Done. Sign out and in (or restart) to test it.
pause
