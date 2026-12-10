@echo off
chcp 65001 >nul
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Apply-Signed-Update.ps1"
if errorlevel 1 pause
