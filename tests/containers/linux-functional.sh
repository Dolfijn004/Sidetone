#!/usr/bin/env bash
# Root side of the functional test: one X display, then the tester user takes over.
# Usage: DISTRO=ubuntu TARGET=source|appimage FUSE_MODE=mount|extract PHASE=full|audio \
#        APPIMAGE=/out/Sidetone-1.0.6.AppImage bash linux-functional.sh
set -uo pipefail
TARGET=${TARGET:-source}
FUSE_MODE=${FUSE_MODE:-mount}
PHASE=${PHASE:-full}
DISTRO=${DISTRO:-unknown}
PREFIX=${PREFIX:-$DISTRO-$( [ "$TARGET" = source ] && echo source || echo "appimage-$FUSE_MODE" )}

rm -rf /work
mkdir -p /work /out /tmp/sbdata
cp -a /src/. /work/ 2>/dev/null
chown -R tester /work /out /tmp/sbdata
chmod -R a+rwX /out

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2
echo "=== xvfb $(DISPLAY=:99 xdpyinfo 2>/dev/null | grep -c dimensions) screen(s)"

su - tester -c "DISTRO='$DISTRO' PREFIX='$PREFIX' TARGET='$TARGET' FUSE_MODE='$FUSE_MODE' PHASE='$PHASE' APPIMAGE='${APPIMAGE:-}' bash /src/tests/containers/linux-functional-user.sh"
echo "=== root done"
