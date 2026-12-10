#!/usr/bin/env bash
# Makes the two inputs the other checks need:
#   /out/linux-unpacked        the app folder the Arch package packs
#   /out/update-feed/          a 1.0.9 AppImage + latest-linux.yml for the update test
set -uo pipefail
rm -rf /work
mkdir -p /work /out
cp -a /src/. /work/
rm -rf /work/release
cd /work

echo "=== node $(node --version)"
apt-get update -qq >/dev/null 2>&1
apt-get install -y --no-install-recommends rpm fakeroot binutils xz-utils >/dev/null 2>&1 || true
npm ci --no-audit --no-fund || { echo "NPM-CI-FAILED"; exit 10; }

echo "=== dir build"
npm run dist:linux:dir || { echo "DIR-BUILD-FAILED"; exit 11; }
rm -rf /out/linux-unpacked
cp -a release/linux-unpacked /out/linux-unpacked || exit 12
du -sh /out/linux-unpacked

echo "=== 1.0.9 AppImage for the update feed"
npx electron-builder --linux appimage --publish never -c.extraMetadata.version=1.0.9 \
  || { echo "FEED-BUILD-FAILED"; exit 13; }
rm -rf /out/update-feed
mkdir -p /out/update-feed
cp release/Sidetone-1.0.9.AppImage release/latest-linux.yml /out/update-feed/ || exit 14
ls -l /out/update-feed
cat /out/update-feed/latest-linux.yml
