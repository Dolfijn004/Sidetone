#!/usr/bin/env bash
# Runs as root inside an Ubuntu 24.04 image: build the AppImage from /src into /out.
set -uo pipefail
rm -rf /work
mkdir -p /work /out
cp -a /src/. /work/
cd /work

echo "=== node $(node --version) npm $(npm --version)"
npm ci --no-audit --no-fund || { echo "NPM-CI-FAILED"; exit 10; }
echo "=== electron-builder --linux appimage"
npm run dist:linux || { echo "APPIMAGE-BUILD-FAILED"; exit 11; }

echo "=== release folder"
ls -la release/*.AppImage 2>/dev/null || { echo "NO-APPIMAGE"; exit 12; }
cp release/*.AppImage /out/ || exit 13
cd /out && sha256sum ./*.AppImage
