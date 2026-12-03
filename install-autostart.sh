#!/usr/bin/env bash
# macOS: paneli oturum açılışında otomatik başlatır (LaunchAgent). Kaldırmak için: ./install-autostart.sh --remove
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PLIST="$HOME/Library/LaunchAgents/com.mitv.panel.plist"
if [ "$1" = "--remove" ]; then
  launchctl bootout "gui/$(id -u)/com.mitv.panel" 2>/dev/null || true
  rm -f "$PLIST"; echo "Otomatik başlatma kaldırıldı."; exit 0
fi
PY="$(command -v python3)"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.mitv.panel</string>
  <key>ProgramArguments</key><array><string>$PY</string><string>$DIR/server.py</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/data/panel.log</string><key>StandardErrorPath</key><string>$DIR/data/panel.log</string>
</dict></plist>
EOF
mkdir -p "$DIR/data"
launchctl bootout "gui/$(id -u)/com.mitv.panel" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Tamam. Panel artık oturum açılınca başlar: http://127.0.0.1:8765"
