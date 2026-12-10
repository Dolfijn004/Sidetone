#!/usr/bin/env bash
# Tester user: sound server + seeded library, then a Wayland session.
set -uo pipefail
export XDG_RUNTIME_DIR=/tmp/xdg-runtime
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"

pulseaudio --start --exit-idle-time=-1 >/tmp/pulse-start.log 2>&1
sleep 1
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard >/dev/null 2>&1
pactl set-default-sink Soundboard >/dev/null 2>&1
echo "=== pulse $(pactl info 2>/dev/null | grep -E 'Server Name|Default Sink' | tr '\n' ' ')"

rm -rf /tmp/sbdata
python3 /src/tests/containers/audio-fixture.py seed /tmp/sbdata

cd /work || exit 1
if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund > /tmp/npm-ci.log 2>&1 || { echo "NPM-CI-FAILED"; exit 10; }
fi
if [ ! -x node_modules/electron/dist/electron ]; then
  version=$(node -p "require('./node_modules/electron/package.json').version")
  rm -rf node_modules/electron/dist
  curl -fsSL -o /tmp/electron.zip \
    "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip"
  unzip -q /tmp/electron.zip -d node_modules/electron/dist
  printf electron > node_modules/electron/path.txt
  chmod +x node_modules/electron/dist/electron
fi
npm run build > /tmp/build.log 2>&1 || { echo "BUILD-FAILED"; tail -20 /tmp/build.log; exit 11; }

exec dbus-run-session -- bash /src/tests/containers/linux-wayland-session.sh
