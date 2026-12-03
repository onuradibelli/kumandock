#!/usr/bin/env bash
# macOS: http://mitv.panel (80. port) adresini panele yönlendirir. Gerekirse sudo ister.
# Kaldırmak için: sudo ./enable-domain.sh --remove
set -e
PORT="${MITV_PANEL_PORT:-8765}"
[ "$(id -u)" -eq 0 ] || { echo "sudo ile çalıştırın: sudo $0"; exit 1; }
ANCHOR=/etc/pf.anchors/com.mitv.panel
PLIST=/Library/LaunchDaemons/com.mitv.panel.redirect.plist
if [ "$1" = "--remove" ]; then
  launchctl bootout system/com.mitv.panel.redirect 2>/dev/null || true
  rm -f "$PLIST" "$ANCHOR"; sed -i '' '/mitv.panel/d' /etc/hosts
  [ -f /etc/pf.conf.bak ] && cp /etc/pf.conf.bak /etc/pf.conf && pfctl -f /etc/pf.conf 2>/dev/null || true
  echo "Kaldırıldı."; exit 0
fi
grep -q "mitv.panel" /etc/hosts || echo "127.0.0.1 mitv.panel" >> /etc/hosts
cat > "$ANCHOR" <<EOF
rdr pass on lo0 inet proto tcp from any to 127.0.0.1 port 80 -> 127.0.0.1 port $PORT
EOF
if ! grep -q 'com.mitv.panel' /etc/pf.conf; then
  [ -f /etc/pf.conf.bak ] || cp /etc/pf.conf /etc/pf.conf.bak
  /usr/bin/python3 - <<'PY'
from pathlib import Path
p = Path("/etc/pf.conf"); t = p.read_text()
t = t.replace('rdr-anchor "com.apple/*"\n', 'rdr-anchor "com.apple/*"\nrdr-anchor "com.mitv.panel"\n', 1)
t = t.rstrip() + '\nload anchor "com.mitv.panel" from "/etc/pf.anchors/com.mitv.panel"\n'
p.write_text(t)
PY
fi
# Yeniden başlatmada kuralı tekrar yükleyen LaunchDaemon
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.mitv.panel.redirect</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>/sbin/pfctl -E; /sbin/pfctl -f /etc/pf.conf</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
EOF
chown root:wheel "$PLIST"; chmod 644 "$PLIST"
pfctl -E 2>/dev/null || true; pfctl -f /etc/pf.conf
launchctl bootout system/com.mitv.panel.redirect 2>/dev/null || true
launchctl bootstrap system "$PLIST"
echo "Tamam: http://mitv.panel  ve  http://127.0.0.1:$PORT"
