@echo off
chcp 65001 >nul
title JUBA Sound Sticker Studio
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [خطأ] Node.js غير مثبّت على جهازك.
  echo [Error] Node.js is not installed. Please install Node.js 20+ from https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Setup] Installing dependencies for first run...
  call npm install
  if errorlevel 1 (
    echo [Error] npm install failed.
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  echo [Info] Server is already running. Opening http://localhost:3000 ...
  start "" "http://localhost:3000"
  exit /b 0
)

echo [Start] Starting JUBA Sound Sticker Studio...
echo [Info] Browser will open automatically at http://localhost:3000
echo [Info] Close this window anytime to stop the server.

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "for ($i=0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process 'http://localhost:3000'; break } } catch {}; Start-Sleep -Milliseconds 350 }"

node server.js
if errorlevel 1 (
  echo.
  echo [Error] Server exited unexpectedly.
  pause
)
