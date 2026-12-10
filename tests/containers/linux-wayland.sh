#!/usr/bin/env bash
# Wayland check: same app under a headless Weston compositor, no X server.
set -uo pipefail
DISTRO=${DISTRO:-ubuntu}
PREFIX=${PREFIX:-$DISTRO-wayland}
PHASE=${PHASE:-wayland}
TARGET=${TARGET:-source}

pgrep -x Xvfb >/dev/null || true
rm -rf /work
mkdir -p /work /out /tmp/sbdata
cp -a /src/. /work/ 2>/dev/null
chown -R tester /work /out /tmp/sbdata

su - tester -c "DISTRO='$DISTRO' PREFIX='$PREFIX' PHASE='$PHASE' TARGET='$TARGET' bash /src/tests/containers/linux-wayland-user.sh"
