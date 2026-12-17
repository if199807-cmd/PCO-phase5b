@echo off
setlocal
cd /d "%~dp0"
node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 LTS, then run this file again.
  echo Verify in PowerShell with node --version. npm is not required.
  pause
  exit /b 1
)
node shared/start-local-shared.mjs --open %*
set "result=%errorlevel%"
pause
exit /b %result%
