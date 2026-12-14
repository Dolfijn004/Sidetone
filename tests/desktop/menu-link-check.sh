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

# Over SSH the environment has no session; logind knows this user's sessions.
# The login screen has a session of its own, so only this user's count.
session=${XDG_SESSION_TYPE:-}
if [ -z "$session" ] || [ "$session" = tty ]; then
  for s in $(loginctl list-sessions --no-legend | awk -v u="$UID" '$2 == u { print $1 }'); do
    type=$(loginctl show-session "$s" -p Type --value 2>/dev/null)
    if [ -n "$type" ] && [ "$type" != tty ]; then session=$type; fi
  done
fi
# The user manager carries the display of the graphical session. The login
# screen runs its own X server on :1024, which must never be used here.
if [ -z "${DISPLAY:-}" ]; then
  DISPLAY=$(systemctl --user show-environment 2>/dev/null | sed -n 's/^DISPLAY=//p')
fi
if [ -z "${DISPLAY:-}" ]; then
  DISPLAY=$(ls /tmp/.X11-unix 2>/dev/null | sed 's/^X/:/' | grep -v '^:1024$' | head -1)
fi
export DISPLAY
# A Wayland session keeps its X cookie in ~/.mutter-Xwaylandauth.*; an X11
# session uses the GDM one.
# XWayland keeps its own cookie in the runtime dir; the X11 login cookie does
# not open it.
if [ "$session" = wayland ]; then
  for f in "${XDG_RUNTIME_DIR:-/run/user/$UID}"/.mutter-Xwaylandauth.* \
           "$HOME"/.mutter-Xwaylandauth.*; do
    if [ -f "$f" ]; then export XAUTHORITY="$f"; break; fi
  done
fi
if [ -z "${XAUTHORITY:-}" ]; then
  XAUTHORITY=$(systemctl --user show-environment 2>/dev/null | sed -n 's/^XAUTHORITY=//p')
fi
if [ -z "${XAUTHORITY:-}" ]; then
  for f in "${XDG_RUNTIME_DIR:-/run/user/$UID}"/.mutter-Xwaylandauth.* \
           "$HOME"/.mutter-Xwaylandauth.* "/run/user/$UID/gdm/Xauthority"; do
    if [ -f "$f" ]; then export XAUTHORITY="$f"; break; fi
  done
fi
note "session type=${session:-unset} display=${DISPLAY:-none} desktop=${XDG_CURRENT_DESKTOP:-unset}"
note "system $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown}"), $(gnome-shell --version 2>/dev/null || echo 'no gnome-shell')"

if [ -n "$DEB" ]; then
  note "install $(basename "$DEB")"
  if sudo -n true 2>/dev/null; then
    sudo apt-get install -y "$DEB" > /tmp/menu-link-install.log 2>&1
  else
    sudo -S apt-get install -y "$DEB" > /tmp/menu-link-install.log 2>&1 \
      <<< "${SUDO_PASS:?set SUDO_PASS for the sudo password}"
  fi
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
if xdotool search --name 'Sidetone' >/dev/null 2>&1; then
  note "window server: X11"
else
  note "window server: Wayland (no X window)"
fi

# A desktop compares StartupWMClass with the class, not the instance name.
if [ "$klass" = "$want" ]; then
  echo "PASS the window class is $klass, so the menu entry links to the window"
else
  fail "the window class is '$klass'; the entry says StartupWMClass=$want"
fi

pkill -u "$USER" -f '/opt/sidetone/sidetone' 2>/dev/null
echo "=== done, failures: $FAILED"
exit "$FAILED"
