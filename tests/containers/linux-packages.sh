#!/usr/bin/env bash
# Installs one Linux build inside a container and checks it. Runs as root.
# Usage:
#   CASE=deb    DISTRO=ubuntu FILE=/out/Sidetone-1.0.8.deb  bash linux-packages.sh
#   CASE=rpm    DISTRO=fedora FILE=/out/Sidetone-1.0.8.rpm  bash linux-packages.sh
#   CASE=pacman DISTRO=arch   FILE=/out/sidetone-1.0.8-1-x86_64.pkg.tar.zst bash linux-packages.sh
#   CASE=appimage DISTRO=ubuntu FILE=/out/Sidetone-1.0.8.AppImage bash linux-packages.sh
#   CASE=appimage-update DISTRO=ubuntu FILE=/out/Sidetone-1.0.8.AppImage \
#     FEED=/out/update-feed bash linux-packages.sh
#   CASE=appimage-update-current DISTRO=ubuntu PREV=/out/prev/Sidetone-1.0.14.AppImage \
#     FILE=/out/Sidetone-1.0.15.AppImage FEED=/out/update-feed bash linux-packages.sh
# The appimage case unpacks the file, so it needs no FUSE. Both update cases do
# need a FUSE mount, because the updater replaces the file that is running;
# --device /dev/fuse --cap-add SYS_ADMIN alone can be refused, so use --privileged.
set -uo pipefail
CASE=${CASE:?CASE is required}
DISTRO=${DISTRO:-unknown}
FILE=${FILE:?FILE is required}
export CASE DISTRO FILE
export FEED=${FEED:-}
export PREV=${PREV:-}
OUT="/out/${DISTRO}-${CASE}"
FAILED=0
fail() { echo "=== FAIL: $*" | tee -a "${OUT}.log"; FAILED=1; }
mkdir -p /out /tmp/sbdata
chmod -R a+rwX /out /tmp/sbdata

{
  echo "=== case $DISTRO/$CASE"
  grep -E '^(ID|VERSION_ID)=' /etc/os-release | tr '\n' ' '; echo
} | tee "${OUT}.log"

case "$CASE" in
  deb)
    DEBIAN_FRONTEND=noninteractive apt-get install -y "$FILE" 2>&1 | tail -25
    ;;
  rpm)
    dnf install -y "$FILE" 2>&1 | tail -25
    ;;
  pacman)
    pacman -Syu --noconfirm --needed >/dev/null 2>&1
    pacman -U --noconfirm "$FILE" 2>&1 | tail -25
    ;;
  appimage-update | appimage-update-current)
    (ldconfig -p | grep -q libfuse.so.2) \
      || DEBIAN_FRONTEND=noninteractive apt-get install -y libfuse2t64 fuse >/dev/null 2>&1
    echo "=== fuse: $(ldconfig -p | grep -c libfuse.so.2) libfuse, $(command -v fusermount || echo no-fusermount)"
    ;;
esac 2>&1 | tee -a "${OUT}.log"

if [ "$CASE" = deb ] || [ "$CASE" = rpm ] || [ "$CASE" = pacman ]; then
  {
    echo "=== installed-by marker: $(cat /usr/share/sidetone/installed-by 2>/dev/null || echo MISSING)"
    echo "=== command: $(command -v sidetone || echo MISSING)"
    echo "=== desktop entry: $(ls /usr/share/applications/sidetone.desktop 2>/dev/null || echo MISSING)"
    entry=/usr/share/applications/sidetone.desktop
    if [ -f "$entry" ]; then
      # The fields a launcher needs, and the icon the entry names.
      grep -E '^(Exec|Icon|Categories|NoDisplay|Hidden)=' "$entry" | tee -a "${OUT}.log"
      icon=$(sed -n 's/^Icon=//p' "$entry")
      echo "=== icon file: $(ls /usr/share/icons/hicolor/*/apps/$icon.* 2>/dev/null || echo MISSING)" | tee -a "${OUT}.log"
    fi
    echo "=== icon: $(ls /usr/share/icons/hicolor/512x512/apps/sidetone.png 2>/dev/null || echo MISSING)"
    echo "=== files in /opt: $(find /opt -maxdepth 1 -mindepth 1 -printf '%f ' 2>/dev/null)"
    echo "=== size on disk: $(du -sh /opt/* 2>/dev/null | tr '\n' ' ')"
  } | tee -a "${OUT}.log"
  case "$CASE" in
    deb) { echo "=== depends:"; dpkg -s sidetone | grep -i '^Depends:'; } | tee -a "${OUT}.log" ;;
    rpm) { echo "=== requires:"; rpm -qR sidetone | grep -vE '^(rpmlib|/bin/sh)' | tr '\n' ' '; echo; } | tee -a "${OUT}.log" ;;
    pacman) { echo "=== depends:"; pacman -Qi sidetone | grep -i '^Depends on'; } | tee -a "${OUT}.log" ;;
  esac
  [ -n "$(command -v sidetone)" ] || fail "the sidetone command is missing"
  ls /usr/share/icons/hicolor/*/apps/sidetone.png >/dev/null 2>&1 \
    || fail "the icon is missing"
  # Name, Categories and StartupWMClass must match the table in docs/linux-test-results.md.
  if [ -f /usr/share/applications/sidetone.desktop ]; then
    if ! bash /src/tests/containers/desktop-entry-check.sh \
      /usr/share/applications/sidetone.desktop 2>&1 | tee -a "${OUT}.log"; then
      fail "the desktop entry does not match the docs"
    fi
  else
    fail "the desktop entry is missing"
  fi
fi

# The checks need a few tools; the leaner images do not always carry them.
missing=$(for tool in python3 stalonetray xwininfo curl; do
  command -v "$tool" >/dev/null 2>&1 || printf '%s ' "$tool"
done)
if [ -n "$missing" ]; then
  echo "=== installing $missing" | tee -a "${OUT}.log"
  # One at a time: a name an archive does not carry must not stop the others.
  for tool in $missing; do
    case "$DISTRO" in
      fedora) dnf install -y "$tool" ;;
      arch) pacman -Sy --noconfirm --needed "$tool" ;;
      *) apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y "$tool" ;;
    esac
  done 2>&1 | tee -a "${OUT}.log" | tail -5
  # The tray watcher needs the dbus bindings, not just the interpreter.
  case "$DISTRO" in
    fedora) dnf install -y python3-dbus ;;
    arch) pacman -Sy --noconfirm --needed python-dbus ;;
    *) DEBIAN_FRONTEND=noninteractive apt-get install -y python3-dbus python3-gi ;;
  esac >/dev/null 2>&1 || true
  echo "=== tools now: $(for tool in $missing; do printf '%s=%s ' "$tool" "$(command -v "$tool" || echo MISSING)"; done)" \
    | tee -a "${OUT}.log"
fi

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2
chown -R tester /tmp/sbdata
chmod -R a+rwX /out
mkdir -p /home/tester/Apps
chown tester /home/tester/Apps

export DISPLAY=:99
# The session writes to its own log, not through a pipe: a server or app that is
# still alive would hold the pipe open, and tee would never return.
timeout 900 su - tester -c "CASE='$CASE' DISTRO='$DISTRO' FILE='$FILE' FEED='$FEED' PREV='$PREV' \
  bash /src/tests/containers/linux-packages-user.sh" >> "${OUT}.log" 2>&1
pkill -9 -u tester >/dev/null 2>&1
cat "${OUT}.log"

# The installed package must answer, name itself Sidetone and report the built version.
# The update cases end on the build from the feed, not the built file, so the version
# cannot be compared. They still have to pass the start and window class checks.
if [ "$CASE" = appimage-update ] || [ "$CASE" = appimage-update-current ]; then
  if ! node /src/tests/containers/package-check.mjs verify "${OUT}.jsonl" '' linux 2>&1 | tee -a "${OUT}.log"; then
    fail "the updated AppImage did not pass its start and window class checks"
  fi
else
  VERSION=$(basename "$FILE" | sed -nE 's/.*[Ss]idetone-([0-9]+\.[0-9]+\.[0-9]+).*/\1/p' | head -1)
  if ! node /src/tests/containers/package-check.mjs verify "${OUT}.jsonl" "$VERSION" linux 2>&1 | tee -a "${OUT}.log"; then
    fail "the installed app did not pass its start and window class checks"
  fi
fi

pkill -9 -u tester >/dev/null 2>&1
echo "=== done"
exit "$FAILED"
