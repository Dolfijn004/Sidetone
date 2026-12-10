#!/usr/bin/env bash
# Runs as root: start Xvfb and a null sink, then run the built AppImage and check it.
# Usage: DISTRO=<name> FUSE_MODE=mount|extract bash test-appimage.sh /out/Sidetone-1.0.6.AppImage
set -uo pipefail
APPIMAGE=${1:?usage: test-appimage.sh <path to .AppImage>}
FUSE_MODE=${FUSE_MODE:-extract}
rm -rf /work /tmp/sbdata
mkdir -p /work /tmp/sbdata /out
cp -a /src/. /work/
chown -R tester /work /tmp/sbdata /out

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2

# The same shape as VB-Cable. The app also creates this sink itself when it is missing,
# so this run starts without one to show that step works.
su - tester -c 'pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1; sleep 1; pactl list short sinks' || echo "PULSE-SETUP-FAILED"
echo "=== FUSE: $(su - tester -c 'ldconfig -p 2>/dev/null | grep -c "libfuse.so.2"') libraries, mode $FUSE_MODE"
su - tester -c 'echo "=== sinks before the app starts"; pactl list short sinks'

# mount = the normal AppImage start, needs /dev/fuse and SYS_ADMIN in the container.
# extract = the fallback for machines without FUSE, APPIMAGE_EXTRACT_AND_RUN=1.
if [ "$FUSE_MODE" = "mount" ]; then
  RUN_ENV=""
else
  RUN_ENV="APPIMAGE_EXTRACT_AND_RUN=1"
fi
su - tester -c "cd /work && DISPLAY=:99 SIDETONE_USER_DATA=/tmp/sbdata $RUN_ENV \
  '$APPIMAGE' --no-sandbox --disable-gpu --disable-dev-shm-usage > /tmp/appimage.log 2>&1 &
  echo \$! > /tmp/appimage.pid"
sleep 20

echo "=== windows on the display"
su - tester -c 'DISPLAY=:99 xwininfo -root -tree 2>&1' | grep -iE 'sidetone|soundboard' || echo "(no window matched)"
echo "=== screenshot"
DISPLAY=:99 import -window root "/out/${DISTRO:-unknown}-${FUSE_MODE}-appimage.png" && echo "screenshot ok" || echo "SCREENSHOT-FAILED"
echo "=== app output"
cat /tmp/appimage.log
echo "=== app log"
cat /tmp/sbdata/sidetone.log 2>/dev/null || cat /tmp/sbdata/soundboard.log 2>/dev/null || echo "(no app log written)"
echo "=== sinks after the app started"
su - tester -c 'pactl list short sinks'

PID=$(cat /tmp/appimage.pid 2>/dev/null || true)
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
  echo "APP-STILL-RUNNING"
  kill "$PID"
else
  echo "APP-NOT-RUNNING"
fi

echo "=== npm test in the same container"
su - tester -c 'cd /work && npm ci --no-audit --no-fund >/dev/null 2>&1; if [ ! -x node_modules/electron/dist/electron ]; then version=$(node -p "require(\"./node_modules/electron/package.json\").version"); rm -rf node_modules/electron/dist; curl -fsSL -o /tmp/electron.zip "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip"; unzip -q /tmp/electron.zip -d node_modules/electron/dist; printf electron > node_modules/electron/path.txt; fi; npm test' || echo "TEST-FAILED"
