@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Enable-PhoneAccess.ps1"
set "FAMILYNITO_SETUP_CODE=%ERRORLEVEL%"
pause
exit /b %FAMILYNITO_SETUP_CODE%
