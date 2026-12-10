#!/usr/bin/env bash
# Inside the session bus: tray host, the app, and the CDP driven test.
set -uo pipefail
export DISPLAY=:99
export SIDETONE_USER_DATA=/tmp/sbdata
export SOUNDBOARD_DISABLE_UPDATES=1
cd /work || exit 1

# A fake Spotify client: if the app ever shells out to it, the call is logged.
mkdir -p /tmp/fakebin
printf '#!/bin/sh\necho "spotify $*" >> /tmp/fake-spotify.log\n' > /tmp/fakebin/spotify
chmod +x /tmp/fakebin/spotify
export PATH="/tmp/fakebin:$PATH"
echo "=== spotify client in PATH: $(command -v spotify)"

python3 /src/tests/containers/sni-watcher.py > /tmp/sni.log 2>&1 &
sleep 1
head -3 /tmp/sni.log
stalonetray --geometry 1x1+0+0 --icon-size 24 > /tmp/stalonetray.log 2>&1 &
sleep 1
echo "=== tray host: $(xwininfo -root -tree 2>/dev/null | grep -ci stalonetray) window(s)"
head -3 /tmp/stalonetray.log

case "${TARGET:-source}" in
  source)
    RUN=(node_modules/.bin/electron .)
    EXTRA=()
    ;;
  appimage)
    RUN=("${APPIMAGE:?APPIMAGE path missing}")
    if [ "${FUSE_MODE:-mount}" = extract ]; then EXTRA=(APPIMAGE_EXTRACT_AND_RUN=1); else EXTRA=(); fi
    ;;
  *)
    echo "UNKNOWN-TARGET ${TARGET}"; exit 1 ;;
esac

echo "=== launch ${RUN[*]} (fuse mode ${FUSE_MODE:-mount})"
env "${EXTRA[@]}" "${RUN[@]}" --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --remote-debugging-port=9222 > /tmp/app.log 2>&1 &
APP=$!

for _ in $(seq 1 90); do
  curl -sf http://127.0.0.1:9222/json/list >/dev/null 2>&1 && break
  sleep 1
done
echo "=== debug port: $(curl -sf http://127.0.0.1:9222/json/list | head -c 120)"
sleep 6

node /src/tests/containers/functional-test.mjs --port=9222 --out=/out \
  --prefix="${PREFIX:-session}" --phase="${PHASE:-full}" 2>&1

echo "=== windows"
xwininfo -root -tree 2>/dev/null | grep -iE 'sidetone|soundboard' || echo "(no window matched)"
import -window root "/out/${PREFIX:-session}-root.png" && echo "screenshot ok"
echo "=== app stdout/stderr (tail)"
tail -30 /tmp/app.log
echo "=== app log (tail)"
tail -60 /tmp/sbdata/sidetone.log 2>/dev/null || echo "(no app log)"
echo "=== tray watcher"
cat /tmp/sni.log
echo "=== fake spotify calls: $(cat /tmp/fake-spotify.log 2>/dev/null | wc -l)"
echo "=== sinks after the run"
pactl list short sinks

if kill -0 "$APP" 2>/dev/null; then
  echo "APP-STILL-RUNNING"
  kill "$APP" 2>/dev/null
  sleep 2
else
  echo "APP-EXITED"
fi
