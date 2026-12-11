#!/usr/bin/env bash
# Runs as root in a Debian/Ubuntu image: build the AppImage, the deb and the rpm
# from /src into /out. `rpm` gives electron-builder the rpmbuild it needs.
set -uo pipefail

rm -rf /work
mkdir -p /work /out
cp -a /src/. /work/
rm -rf /work/release
cd /work

echo "=== node $(node --version) npm $(npm --version)"
apt-get update -qq >/dev/null 2>&1
apt-get install -y --no-install-recommends rpm fakeroot binutils xz-utils \
  >/dev/null 2>&1 || echo "WARN: could not install rpm/fakeroot/binutils/xz-utils"

npm ci --no-audit --no-fund || { echo "NPM-CI-FAILED"; exit 10; }

echo "=== npm run dist:linux"
npm run dist:linux || { echo "LINUX-BUILD-FAILED"; exit 11; }

echo "=== release folder"
ls -lh release/ | grep -E 'AppImage|\.deb|\.rpm|latest-linux' || { echo "NO-PACKAGES"; exit 12; }

cp release/*.AppImage release/*.deb release/*.rpm release/latest-linux.yml /out/ 2>/dev/null
# The Arch package packs this folder; keep it next to the files above.
rm -rf /out/linux-unpacked
cp -a release/linux-unpacked /out/linux-unpacked
cd /out && sha256sum ./*.AppImage ./*.deb ./*.rpm && du -sh /out/linux-unpacked

echo "=== 1.0.9 AppImage for the update test"
cd /work
npx electron-builder --linux appimage --publish never -c.extraMetadata.version=1.0.9 \
  || { echo "FEED-BUILD-FAILED"; exit 13; }
rm -rf /out/update-feed
mkdir -p /out/update-feed
cp release/Sidetone-1.0.9.AppImage release/latest-linux.yml /out/update-feed/ || exit 14
ls -l /out/update-feed
