@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0"
set "FAMILYNITO_NODE=%~dp0node.exe"
if not exist "%FAMILYNITO_NODE%" (
  set "FAMILYNITO_NODE=node.exe"
  node.exe -e "const major = Number(process.versions.node.split('.')[0]); if (major < 24) process.exit(1)" 2>nul
  if errorlevel 1 (
    echo FamilyNito V8 requires Node.js 24 or newer on this computer.
    pause
    popd
    exit /b 1
  )
)
"%FAMILYNITO_NODE%" "%~dp0server.cjs" --open
set "FAMILYNITO_EXIT_CODE=%ERRORLEVEL%"
if not "%FAMILYNITO_EXIT_CODE%"=="0" pause
popd
exit /b %FAMILYNITO_EXIT_CODE%
