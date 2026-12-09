#!/usr/bin/env bash
# Runs as the unprivileged tester user inside the container.
set -uo pipefail
cd /work
echo "=== node $(node --version) npm $(npm --version) on $(. /etc/os-release && echo "$PRETTY_NAME")"
echo "=== npm ci"
npm ci --no-audit --no-fund || { echo "NPM-CI-FAILED"; exit 10; }
# npm 12 on Arch skips electron's install script and its own installer exits
# without extracting, so fetch the release zip directly.
if [ ! -x node_modules/electron/dist/electron ]; then
  echo "=== electron binary missing, fetching the release zip"
  version=$(node -p "require('./node_modules/electron/package.json').version")
  rm -rf node_modules/electron/dist
  curl -fsSL -o /tmp/electron.zip \
    "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip" \
    || { echo "ELECTRON-DOWNLOAD-FAILED"; exit 13; }
  unzip -q /tmp/electron.zip -d node_modules/electron/dist || { echo "ELECTRON-UNZIP-FAILED"; exit 13; }
  printf electron > node_modules/electron/path.txt
  chmod +x node_modules/electron/dist/electron
fi
echo "=== typecheck"
npm run typecheck || { echo "TYPECHECK-FAILED"; exit 11; }
echo "=== npm test"
npm test || { echo "TEST-FAILED"; exit 12; }

export DISPLAY=:99
export SOUNDBOARD_USER_DATA=/tmp/sbdata
export SOUNDBOARD_DISABLE_UPDATES=1
rm -rf /tmp/sbdata
echo "=== launch the app under Xvfb"
node_modules/.bin/electron . --no-sandbox --disable-gpu --disable-dev-shm-usage > /tmp/electron.log 2>&1 &
APP=$!
sleep 18
echo "=== windows on the display"
xwininfo -root -tree 2>&1 | grep -iE 'sidetone|soundboard|electron' || echo "(no window matched)"
echo "=== screenshot"
import -window root "/out/${DISTRO:-unknown}-app.png" && echo "screenshot ok" || echo "SCREENSHOT-FAILED"
echo "=== electron stdout/stderr"
cat /tmp/electron.log
echo "=== app log"
cat /tmp/sbdata/soundboard.log 2>/dev/null || echo "(no app log written)"
if kill -0 "$APP" 2>/dev/null; then
  echo "APP-STILL-RUNNING"
  kill "$APP"
  sleep 3
else
  wait "$APP"
  echo "APP-EXITED-WITH=$?"
fi
