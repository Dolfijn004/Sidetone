#!/usr/bin/env bash
# Compares the Name and Categories of a desktop entry with the table in
# docs/linux-test-results.md ("Launcher entry, all three packages").
# Usage: bash desktop-entry-check.sh <sidetone.desktop> [docs/linux-test-results.md]
#
# The expected values come from the doc, not from this file. A doc edit changes
# what the release checks, so the packages and the table cannot drift apart.
set -uo pipefail
FILE=${1:?a desktop entry file is required}
HERE=$(cd "$(dirname "$0")" && pwd)
DOC=${2:-$HERE/../../docs/linux-test-results.md}

[ -f "$FILE" ] || { echo "FAIL the desktop entry is missing: $FILE"; exit 1; }
[ -f "$DOC" ] || { echo "FAIL the docs file is missing: $DOC"; exit 1; }

# Only the [Desktop Entry] group counts; a later [Desktop Action ...] group may
# carry its own Name.
entry_value() {
  awk -v key="$1" '
    { line = $0; sub(/\r$/, "", line) }
    line ~ /^\[/ { inside = (line == "[Desktop Entry]"); next }
    inside && index(line, key "=") == 1 { print substr(line, length(key) + 2); exit }
  ' "$FILE"
}

# The table row reads: | `Name` | `Sidetone` | same | same |
doc_value() {
  awk -F'|' -v key="$1" '
    {
      field = $2; gsub(/^ +| +$/, "", field)
      if (field != "`" key "`") next
      value = $3; gsub(/[`\r]/, "", value); gsub(/^ +| +$/, "", value)
      print value
      exit
    }
  ' "$DOC"
}

want_name=$(doc_value Name)
want_categories=$(doc_value Categories)
if [ -z "$want_name" ] || [ -z "$want_categories" ]; then
  echo "FAIL cannot read Name and Categories from the table in $DOC"
  exit 1
fi

name=$(entry_value Name)
categories=$(entry_value Categories)
echo "=== expected: Name=$want_name Categories=$want_categories (from $DOC)"
echo "=== desktop entry: $FILE"
echo "=== Name=$name"
echo "=== Categories=$categories"

if [ "$name" = "$want_name" ] && [ "$categories" = "$want_categories" ]; then
  echo "PASS the entry reads Name=$want_name and Categories=$want_categories"
  exit 0
fi
[ "$name" = "$want_name" ] || echo "FAIL Name is '$name', the docs say '$want_name'"
[ "$categories" = "$want_categories" ] || echo "FAIL Categories is '$categories', the docs say '$want_categories'"
exit 1
