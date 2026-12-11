#!/usr/bin/env bash
# Builds the Arch package inside archlinux:latest. makepkg refuses to run as
# root, so the tree is copied to a normal user first.
#
#   docker run --rm -v "$PWD:/src" -v "$PWD/release:/out" \
#     archlinux:latest bash /src/packaging/arch/build-in-container.sh
set -euo pipefail

echo "=== installing base-devel"
pacman -Syu --noconfirm --needed base-devel >/dev/null

id builder >/dev/null 2>&1 || useradd -m builder
rm -rf /home/builder/src
cp -a /src /home/builder/src
rm -rf /home/builder/src/release/arch
# /out may hold the app folder from a build on another distro.
if [ ! -d /home/builder/src/release/linux-unpacked ] && [ -d /out/linux-unpacked ]; then
  mkdir -p /home/builder/src/release
  cp -a /out/linux-unpacked /home/builder/src/release/linux-unpacked
fi
chown -R builder:builder /home/builder/src

echo "=== building as builder"
su builder -c 'cd /home/builder/src && bash packaging/arch/build.sh'

mkdir -p /out
cp /home/builder/src/release/*.pkg.tar.zst /out/
ls -lh /out/*.pkg.tar.zst
