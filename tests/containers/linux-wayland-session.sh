#!/usr/bin/env bash
# Headless Weston, then the app on the Wayland backend.
set -uo pipefail
export XDG_RUNTIME_DIR=/tmp/xdg-runtime
export SIDETONE_USER_DATA=/tmp/sbdata
export SOUNDBOARD_DISABLE_UPDATES=1
export WAYLAND_DISPLAY=wayland-sidetone
cd /work || exit 1

weston --backend=headless-backend.so --socket="$WAYLAND_DISPLAY" --width=1280 --height=900 \
  --idle-time=0 > /tmp/weston.log 2>&1 &
WESTON=$!
sleep 4
echo "=== weston socket: $(ls -la "$XDG_RUNTIME_DIR" | grep -c wayland)"
grep -iE "error|fatal" /tmp/weston.log | head -5

env ELECTRON_OZONE_PLATFORM_HINT=wayland node_modules/.bin/electron . \
  --ozone-platform=wayland --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --remote-debugging-port=9222 > /tmp/app.log 2>&1 &
APP=$!
for _ in $(seq 1 90); do
  curl -sf http://127.0.0.1:9222/json/list >/dev/null 2>&1 && break
  sleep 1
done
sleep 6

node /src/tests/containers/functional-test.mjs --port=9222 --out=/out \
  --prefix="${PREFIX:-wayland}" --phase="${PHASE:-wayland}" 2>&1

echo "=== app stdout/stderr (tail)"
tail -40 /tmp/app.log
echo "=== wayland related app log"
grep -iE "wayland|ozone|globalShortcut|hotkey" /tmp/sbdata/sidetone.log | tail -20
import -window root "/out/${PREFIX:-wayland}-root.png" 2>/dev/null && echo "x11 screenshot ok" \
  || echo "(no X11 display: expected under Weston)"

if kill -0 "$APP" 2>/dev/null; then echo "APP-STILL-RUNNING"; kill "$APP"; sleep 2; else echo "APP-EXITED"; fi
kill "$WESTON" 2>/dev/null
