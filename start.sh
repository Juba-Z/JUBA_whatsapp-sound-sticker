#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[خطأ] Node.js غير مثبّت على جهازك."
  echo "[Error] Node.js is not installed. Please install Node.js 20+ from https://nodejs.org"
  echo ""
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[Setup] Installing dependencies for first run..."
  npm install
fi

PORT="${PORT:-3000}"
URL="http://localhost:${PORT}"

open_browser() {
  if command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
}

if curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "[Info] Server is already running. Opening ${URL} ..."
  open_browser
  exit 0
fi

echo "[Start] Starting JUBA Sound Sticker Studio..."
(
  for _ in $(seq 1 40); do
    if curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      open_browser
      break
    fi
    sleep 0.35
  done
) &

exec node server.js
