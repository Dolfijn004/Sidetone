#!/usr/bin/env bash
# One-time check on a real GNOME desktop: does the installed menu entry link to
# the running window? Run it inside the desktop session, as the desktop user.
# Usage: bash tests/desktop/menu-link-check.sh [Sidetone-<version>.deb]
#
# The desktop links a window to a menu entry by the window class: the second
# string of WM_CLASS must equal StartupWMClass in the entry. This reads both,
# after starting the app the way the menu does, on the session that is open.
set -uo pipefail
DEB=${1:-}
ENTRY=/usr/share/applications/sidetone.desktop
FAILED=0
note() { echo "=== $*"; }
fail() { echo "FAIL: $*"; FAILED=1; }

session=${XDG_SESSION_TYPE:-unset}
# The script needs the display of the session that is on screen.
if [ -z "${DISPLAY:-}" ]; then
  echo "FAIL no DISPLAY: run this inside the desktop session"
  exit 1
fi
note "session type=${session:-unset} display=${DISPLAY:-none} desktop=${XDG_CURRENT_DESKTOP:-unset}"
note "system $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown}"), $(gnome-shell --version 2>/dev/null || echo 'no gnome-shell')"

if [ -n "$DEB" ]; then
  note "install $(basename "$DEB")"
  # sudo asks on the terminal when it needs a password, so nothing to set.
  sudo apt-get install -y "$DEB" > /tmp/menu-link-install.log 2>&1
  code=$?
  tail -3 /tmp/menu-link-install.log
  [ "$code" = 0 ] || fail "the deb did not install (exit $code); see /tmp/menu-link-install.log"
  note "installed version: $(dpkg-query -W -f='${Version}' sidetone 2>/dev/null || echo none)"
fi

# The entry is sidetone.desktop from 1.0.12; older builds used another name.
if [ ! -f "$ENTRY" ]; then
  ENTRY=$(grep -lE '^Exec=.*/opt/sidetone/sidetone' /usr/share/applications/*.desktop 2>/dev/null | head -1)
fi
[ -f "$ENTRY" ] || { fail "no menu entry runs /opt/sidetone/sidetone"; exit 1; }
want=$(awk -F= '/^StartupWMClass=/{print $2; exit}' "$ENTRY")
note "entry: $(grep -E '^(Name|Exec|StartupWMClass)=' "$ENTRY" | tr '\n' ' ')"
[ -n "$want" ] || fail "the entry has no StartupWMClass"
if desktop-file-validate "$ENTRY"; then note "desktop-file-validate: ok"; else fail "desktop-file-validate"; fi

# Start it the way the menu does, not from the binary path.
pkill -u "$USER" -f '/opt/sidetone/sidetone' 2>/dev/null
sleep 1
note "launch: gtk-launch sidetone"
gtk-launch sidetone > /tmp/menu-link-launch.log 2>&1
code=$?
[ "$code" = 0 ] || fail "gtk-launch exited $code; see /tmp/menu-link-launch.log"

# The window takes a few seconds to appear. A window only counts when its class
# mentions sidetone, so a terminal with the name in its title cannot match.
win=
for _ in $(seq 1 30); do
  for id in $(xdotool search --name '^Sidetone$' 2>/dev/null); do
    case "$(xprop -id "$id" WM_CLASS 2>/dev/null)" in
      *[Ss]idetone*) win=$id; break ;;
    esac
  done
  if [ -n "$win" ]; then break; fi
  sleep 1
done
# Nothing matched: show what the window with that title does carry.
if [ -z "$win" ]; then
  win=$(xdotool search --name '^Sidetone$' 2>/dev/null | head -1)
fi
if [ -z "$win" ]; then
  fail "no window named Sidetone on display ${DISPLAY:-none}"
  tail -5 /tmp/menu-link-launch.log
  exit 1
fi

note "window $(xdotool getwindowname "$win") ($win)"
line=$(xprop -id "$win" WM_CLASS 2>/dev/null)
instance=$(sed -nE 's/.*"([^"]*)", *"([^"]*)".*/\1/p' <<< "$line")
klass=$(sed -nE 's/.*"([^"]*)", *"([^"]*)".*/\2/p' <<< "$line")
echo "=== WM_CLASS: \"$instance\" \"$klass\""
echo "=== StartupWMClass=$want in $ENTRY"

# A desktop compares StartupWMClass with the class, not the instance name.
if [ "$klass" = "$want" ]; then
  echo "PASS the window class is $klass, so the menu entry links to the window"
else
  fail "the window class is '$klass'; the entry says StartupWMClass=$want"
fi

pkill -u "$USER" -f '/opt/sidetone/sidetone' 2>/dev/null
echo "=== done, failures: $FAILED"
exit "$FAILED"
