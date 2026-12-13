#!/usr/bin/env bash
# Reads WM_CLASS of the running app window and compares it with the
# StartupWMClass in the installed menu entry. Runs under Xvfb, so X11 only.
# Usage: bash window-class-check.sh <sidetone.desktop> [window title]
#
# A desktop links a running window to its menu entry through the class, the
# second string of WM_CLASS. The entry is checked at install time; this checks
# the other side, the window.
set -uo pipefail
ENTRY=${1:?a desktop entry file is required}
TITLE=${2:-Sidetone}

[ -f "$ENTRY" ] || { echo "FAIL the desktop entry is missing: $ENTRY"; exit 1; }

# Only the [Desktop Entry] group counts.
want=$(awk '
  { line = $0; sub(/\r$/, "", line) }
  line ~ /^\[/ { inside = (line == "[Desktop Entry]"); next }
  inside && index(line, "StartupWMClass=") == 1 { print substr(line, 16); exit }
' "$ENTRY")
[ -n "$want" ] || { echo "FAIL the entry has no StartupWMClass: $ENTRY"; exit 1; }

# xwininfo -tree prints the WM_CLASS of each named window:
#   0x2a00002 "Sidetone": ("sidetone" "sidetone")  1200x820+0+0
line=$(xwininfo -root -tree 2>/dev/null | awk -v t="\"$TITLE\"" 'index($0, t) && index($0, "(\"") { print; exit }')
[ -n "$line" ] || { echo "FAIL no window titled $TITLE on DISPLAY=${DISPLAY:-unset}"; exit 1; }

id=$(printf '%s\n' "$line" | awk '{ print $1 }')
instance=$(printf '%s\n' "$line" | sed -nE 's/^[^(]*\("([^"]*)" "[^"]*"\).*/\1/p')
klass=$(printf '%s\n' "$line" | sed -nE 's/^[^(]*\("[^"]*" "([^"]*)"\).*/\1/p')
echo "=== window $id ($TITLE)"
echo "=== WM_CLASS: \"$instance\" \"$klass\""
echo "=== StartupWMClass=$want in $ENTRY"

# A desktop compares StartupWMClass with the class, not the instance name.
if [ "$klass" = "$want" ]; then
  echo "PASS the window class matches StartupWMClass=$want"
  exit 0
fi
echo "FAIL the window class is \"$klass\"; the entry says StartupWMClass=$want"
# Also as an annotation: the log is long, and the class is what a fix needs.
echo "::error title=Window class::WM_CLASS is \"$instance\" \"$klass\"; StartupWMClass=$want"
exit 1
