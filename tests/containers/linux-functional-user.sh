#!/usr/bin/env bash
# Runs as the tester user: sound server, seed library, then a private session bus.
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
pactl list short sinks

rm -rf /tmp/sbdata
python3 /src/tests/containers/audio-fixture.py seed /tmp/sbdata
ls -la /tmp/sbdata /tmp/sbdata/sounds

if [ "${TARGET:-source}" = source ]; then
  cd /work || exit 1
  echo "=== npm ci"
  npm ci --no-audit --no-fund > /tmp/npm-ci.log 2>&1 || { echo "NPM-CI-FAILED"; tail -20 /tmp/npm-ci.log; exit 10; }
  if [ ! -x node_modules/electron/dist/electron ]; then
    echo "=== electron binary missing, fetching the release zip"
    version=$(node -p "require('./node_modules/electron/package.json').version")
    rm -rf node_modules/electron/dist
    curl -fsSL -o /tmp/electron.zip \
      "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip" \
      || { echo "ELECTRON-DOWNLOAD-FAILED"; exit 13; }
    unzip -q /tmp/electron.zip -d node_modules/electron/dist
    printf electron > node_modules/electron/path.txt
    chmod +x node_modules/electron/dist/electron
  fi
  echo "=== npm run build"
  npm run build > /tmp/build.log 2>&1 || { echo "BUILD-FAILED"; tail -20 /tmp/build.log; exit 11; }
fi

exec dbus-run-session -- bash /src/tests/containers/linux-functional-session.sh
