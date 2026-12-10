#!/usr/bin/env bash
# Builds Sidetone-<version>-1-x86_64.pkg.tar.zst from release/linux-unpacked.
#
# Runs on Arch Linux (makepkg). From another distro, use build-in-container.sh,
# which copies the tree into archlinux:latest and runs this script there.
#
#   npm run dist:linux:dir      # first: makes release/linux-unpacked
#   npm run package:arch        # then: this script
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
unpacked="$root/release/linux-unpacked"
if [ ! -d "$unpacked" ]; then
  echo "release/linux-unpacked is missing. Run: npm run dist:linux:dir" >&2
  exit 1
fi
version=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' "$root/package.json" | head -1)
[ -n "$version" ] || { echo "Cannot read the version from package.json" >&2; exit 1; }

work="$root/release/arch"
rm -rf "$work"
mkdir -p "$work"

echo "=== packing release/linux-unpacked ($version)"
tar czf "$work/Sidetone-$version-linux-x64.tar.gz" -C "$unpacked" .
cp "$root/build/icon.png" "$work/sidetone.png"

sha=$(sha256sum "$work/Sidetone-$version-linux-x64.tar.gz" | cut -d' ' -f1)
iconsha=$(sha256sum "$work/sidetone.png" | cut -d' ' -f1)
sed -e "s/@VERSION@/$version/g" -e "s/@SHA256@/$sha/" -e "s/@ICONSHA@/$iconsha/" \
  "$root/packaging/arch/PKGBUILD.in" > "$work/PKGBUILD"

echo "=== makepkg"
cd "$work"
# --nodeps: the app arrives as a ready folder, so nothing is compiled and the
# build user never installs anything. The depends list still reaches pacman.
makepkg -f --nodeps --noconfirm
cp ./*.pkg.tar.zst "$root/release/"
echo "=== release/$(basename ./*.pkg.tar.zst)"
