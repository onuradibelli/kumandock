#!/usr/bin/env bash
# Paneli başlatır. Kullanım: ./start.sh   (demo için: MITV_DEMO=1 ./start.sh)
cd "$(dirname "$0")" || exit 1
PORT="${MITV_PANEL_PORT:-8765}"
echo "Mi TV Panel: http://127.0.0.1:${PORT}"
( sleep 1; command -v open >/dev/null && open "http://127.0.0.1:${PORT}" || command -v xdg-open >/dev/null && xdg-open "http://127.0.0.1:${PORT}" ) >/dev/null 2>&1 &
exec python3 server.py
