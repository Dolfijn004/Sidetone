#!/usr/bin/env bash
# Extracts a Sidetone AppImage and checks its menu entry and its icon links.
# Usage:
#   bash appimage-check.sh release/Sidetone-<version>.AppImage
#   bash appimage-check.sh squashfs-root        # checks an unpacked image
#
# The entry must read what docs/linux-test-results.md says, and both .DirIcon and
# sidetone.png must link to the icon file that the entry names. The release job
# runs this before the install tests, so a difference stops the upload.
set -uo pipefail
ARG=${1:?an AppImage file or an unpacked squashfs-root folder is required}
HERE=$(cd "$(dirname "$0")" && pwd)
WANT_ICON='usr/share/icons/hicolor/512x512/apps/sidetone.png'
PNG_HEADER='89504e470d0a1a0a'
status=0
fail() {
  echo "FAIL $*"
  status=1
}

tmp=''
cleanup() {
  [ -n "$tmp" ] && rm -rf "$tmp"
}
trap cleanup EXIT

if [ -d "$ARG" ]; then
  root=$ARG
else
  [ -f "$ARG" ] || { echo "FAIL the AppImage is missing: $ARG"; exit 1; }
  app=$(cd "$(dirname "$ARG")" && pwd)/$(basename "$ARG")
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
  if [ "$target" != "$WANT_ICON" ]; then
    fail "$link points at '$target', the docs say '$WANT_ICON'"
    continue
  fi
  echo "=== $link -> $target"
done

if [ ! -f "$root/$WANT_ICON" ]; then
  fail "the icon is missing: $WANT_ICON"
else
  header=$(od -An -N8 -tx1 "$root/$WANT_ICON" | tr -d ' \n')
  if [ "$header" != "$PNG_HEADER" ]; then
    fail "$WANT_ICON is not a PNG file"
  else
    echo "=== icon: $WANT_ICON, $(wc -c < "$root/$WANT_ICON") bytes, PNG"
  fi
fi

if [ "$status" = 0 ]; then
  echo "PASS the AppImage entry and its icon links match the docs"
fi
exit "$status"
