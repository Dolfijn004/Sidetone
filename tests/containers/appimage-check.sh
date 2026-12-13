#!/usr/bin/env bash
# Checks a Sidetone AppImage: its menu entry, and that both icon links point at
# the icon file that the entry names.
# Usage: bash appimage-check.sh <Sidetone-<version>.AppImage> | <squashfs-root>
set -uo pipefail
ARG=${1:?an AppImage file or an unpacked squashfs-root folder is required}
HERE=$(cd "$(dirname "$0")" && pwd)
WANT_ICON='usr/share/icons/hicolor/512x512/apps/sidetone.png'
status=0
tmp=''
fail() { echo "FAIL $*"; status=1; }
cleanup() { [ -z "$tmp" ] || rm -rf "$tmp"; }
trap cleanup EXIT

if [ -d "$ARG" ]; then
  root=$ARG
else
  [ -f "$ARG" ] || { echo "FAIL the AppImage is missing: $ARG"; exit 1; }
  app=$(realpath "$ARG")
  chmod +x "$app"
  tmp=$(mktemp -d)
  if ! (cd "$tmp" && "$app" --appimage-extract > extract.log 2>&1); then
    echo "FAIL the AppImage did not unpack"
    cat "$tmp/extract.log" 2>/dev/null
    exit 1
  fi
  root="$tmp/squashfs-root"
fi

echo "=== AppImage root: $root"
bash "$HERE/desktop-entry-check.sh" "$root/sidetone.desktop" || status=1

for link in .DirIcon sidetone.png; do
  if [ ! -L "$root/$link" ]; then
    fail "$link is not a symlink"
    continue
  fi
  target=$(readlink "$root/$link")
  echo "=== $link -> $target"
  [ "$target" = "$WANT_ICON" ] || fail "$link points at '$target', the docs say '$WANT_ICON'"
done

if [ -f "$root/$WANT_ICON" ]; then
  echo "=== icon: $WANT_ICON, $(wc -c < "$root/$WANT_ICON") bytes"
else
  fail "the icon is missing: $WANT_ICON"
fi

if [ "$status" = 0 ]; then
  echo "PASS the AppImage entry and its icon links match the docs"
fi
exit "$status"
