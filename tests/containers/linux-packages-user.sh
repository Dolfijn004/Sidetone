#!/usr/bin/env bash
# Runs as the tester user: sound server, then a private session bus for the tray.
set -uo pipefail
export DISPLAY=:99
export XDG_RUNTIME_DIR=/tmp/xdg-runtime
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"

pulseaudio --start --exit-idle-time=-1 >/tmp/pulse-start.log 2>&1
sleep 1
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard >/dev/null 2>&1
pactl set-default-sink Soundboard >/dev/null 2>&1
echo "=== pulse $(pactl info 2>/dev/null | grep -E 'Server Name|Default Sink' | tr '\n' ' ')"

if [ "${CASE:-}" = appimage-update ]; then
  cp "$FILE" /home/tester/Apps/Sidetone-1.0.8.AppImage
  chmod +x /home/tester/Apps/Sidetone-1.0.8.AppImage
fi

if [ "${CASE:-}" = appimage ]; then
  cp "$FILE" /home/tester/Apps/Sidetone.AppImage
  chmod +x /home/tester/Apps/Sidetone.AppImage
fi

if [ "${CASE:-}" = appimage-update-current ]; then
  [ -n "${PREV:-}" ] || { echo '=== FAIL PREV is missing'; exit 1; }
  cp "$PREV" /home/tester/Apps/Sidetone-prev.AppImage
  chmod +x /home/tester/Apps/Sidetone-prev.AppImage
fi

exec dbus-run-session -- bash /src/tests/containers/linux-packages-session.sh
