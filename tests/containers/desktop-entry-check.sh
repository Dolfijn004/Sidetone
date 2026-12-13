#!/usr/bin/env bash
# Reads Name and Categories from a desktop entry and compares them with the docs.
# Usage: bash desktop-entry-check.sh <sidetone.desktop>
#
# The expected values are the ones in docs/linux-test-results.md, under
# "Launcher entry, all three packages". When that table changes, change this file
# with it. The release job runs this on the installed deb, the installed rpm and
# the desktop entry inside the AppImage, and stops before the upload on a mismatch.
set -uo pipefail
FILE=${1:?a desktop entry file is required}
WANT_NAME='Sidetone'
WANT_CATEGORIES='AudioVideo;Audio;'

if [ ! -f "$FILE" ]; then
  echo "FAIL the desktop entry is missing: $FILE"
  exit 1
fi

# Only the [Desktop Entry] group counts; a later [Desktop Action ...] group may
# carry its own Name.
value() {
  awk -v key="$1" '
    { line = $0; sub(/\r$/, "", line) }
    line ~ /^\[/ { inside = (line == "[Desktop Entry]"); next }
    inside && index(line, key "=") == 1 { print substr(line, length(key) + 2); exit }
  ' "$FILE"
}

name=$(value Name)
categories=$(value Categories)
echo "=== desktop entry: $FILE"
echo "=== Name=$name"
echo "=== Categories=$categories"

status=0
[ "$name" = "$WANT_NAME" ] || {
  echo "FAIL Name is '$name', the docs say '$WANT_NAME'"
  status=1
}
[ "$categories" = "$WANT_CATEGORIES" ] || {
  echo "FAIL Categories is '$categories', the docs say '$WANT_CATEGORIES'"
  status=1
}

if [ "$status" = 0 ]; then
  echo "PASS the entry reads Name=$WANT_NAME and Categories=$WANT_CATEGORIES"
fi
exit "$status"
