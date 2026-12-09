#!/usr/bin/env bash
# Runs as root in the Ubuntu image. Unpacks the source archive into an empty folder,
# builds it there, starts it under Xvfb, and builds the AppImage from it.
# Usage: docker run --rm -v <dir with zip>:/v -v <dir>:/out sbl-ubuntu bash /src/tests/containers/verify-source-archive.sh
set -uo pipefail
ZIP=${ZIP:-/v/Sidetone-1.0.6-linux-source.zip}
rm -rf /work
mkdir -p /work /out
unzip -q "$ZIP" -d /work || { echo UNZIP-FAILED; exit 9; }
SRC=/work/Sidetone-1.0.6-linux-source
cd "$SRC" || { echo NO-SOURCE-DIR; exit 9; }
echo "=== files in the archive: $(find . -type f | wc -l)"
node -e "const p=require('./package.json'); console.log('=== package', p.productName, p.version)"
chown -R tester /work

echo "=== npm ci"
npm ci --no-audit --no-fund || { echo NPM-CI-FAILED; exit 10; }
echo "=== typecheck"
npm run typecheck || { echo TYPECHECK-FAILED; exit 11; }
echo "=== npm test"
npm test || { echo TEST-FAILED; exit 12; }

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2
su - tester -c 'pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1; sleep 1'
rm -rf /tmp/sbdata
mkdir -p /tmp/sbdata
chown tester /tmp/sbdata
su - tester -c "cd $SRC && DISPLAY=:99 SIDETONE_USER_DATA=/tmp/sbdata node_modules/.bin/electron . --no-sandbox --disable-gpu > /tmp/app.log 2>&1 & echo \$! > /tmp/app.pid"
sleep 18
echo "=== windows on the display"
su - tester -c 'DISPLAY=:99 xwininfo -root -tree' | grep -i sidetone || echo "(no window matched)"
echo "=== screenshot"
DISPLAY=:99 import -window root /out/source-build-app.png && echo "screenshot ok" || echo "SCREENSHOT-FAILED"
echo "=== app log"
head -8 /tmp/sbdata/sidetone.log 2>/dev/null || echo "(no app log)"
kill "$(cat /tmp/app.pid 2>/dev/null || echo 0)" 2>/dev/null || true

echo "=== AppImage build from the archive"
npm run dist:linux || { echo APPIMAGE-FAILED; exit 13; }
ls -la release/*.AppImage
sha256sum release/*.AppImage
