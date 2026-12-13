#!/usr/bin/env bash
# Inside the session bus for the package check: tray host, the installed app, the
# update panel through CDP, and for the AppImage the full replace-in-place run.
set -uo pipefail
export DISPLAY=:99
export SIDETONE_USER_DATA=/tmp/sbdata
OUT="/out/${DISTRO}-${CASE}"
RESULT="${OUT}.jsonl"
: > "$RESULT"

# The root script already copies this output into $OUT.log.
note() { echo "$*"; }

python3 /src/tests/containers/sni-watcher.py > /tmp/sni.log 2>&1 &
sleep 1
stalonetray --geometry 1x1+0+0 --icon-size 24 > /tmp/stalonetray.log 2>&1 &
sleep 1
note "=== tray host: $(xwininfo -root -tree 2>/dev/null | grep -ci stalonetray) window(s), $(grep -c REGISTER /tmp/sni.log 2>/dev/null || echo 0) item(s) registered"

# The feed: a folder with the new AppImage for the update cases, a release JSON
# for a package.
if [ "$CASE" = appimage-update ] || [ "$CASE" = appimage-update-current ]; then
  ( cd "$FEED" && python3 -m http.server 8099 --bind 127.0.0.1 ) > /tmp/http.log 2>&1 &
  export SIDETONE_UPDATE_URL=http://127.0.0.1:8099
else
  mkdir -p /tmp/feed
  cat > /tmp/feed/latest.json <<'EOF'
{
  "tag_name": "v1.0.9",
  "html_url": "https://github.com/Dolfijn004/Sidetone/releases/tag/v1.0.9",
  "assets": [
    {"name": "Sidetone-1.0.9.AppImage"},
    {"name": "Sidetone-1.0.9.deb"},
    {"name": "Sidetone-1.0.9.rpm"},
    {"name": "Sidetone-1.0.9-1-x86_64.pkg.tar.zst"},
    {"name": "latest-linux.yml"}
  ]
}
EOF
  ( cd /tmp/feed && python3 -m http.server 8099 --bind 127.0.0.1 ) > /tmp/http.log 2>&1 &
  export SIDETONE_UPDATE_FEED=http://127.0.0.1:8099/latest.json
fi
code=000
for _ in $(seq 1 30); do
  code=$(curl -sf --max-time 5 -o /dev/null -w '%{http_code}' ${SIDETONE_UPDATE_FEED:-$SIDETONE_UPDATE_URL/latest-linux.yml})
  [ "$code" = 200 ] && break
  sleep 1
done
note "=== feed: $code"
[ "$code" = 200 ] || cat /tmp/http.log >> "$OUT.log" 2>/dev/null

if [ "$CASE" = appimage-update ]; then
  RUN=(/home/tester/Apps/Sidetone-1.0.8.AppImage)
elif [ "$CASE" = appimage-update-current ]; then
  # The previous release, downloaded by the job; the feed holds the new build.
  RUN=(/home/tester/Apps/Sidetone-prev.AppImage)
elif [ "$CASE" = appimage ]; then
  # Run the file itself, unpacked: the container has no FUSE, and this is the
  # runtime a user gets. The unpacked copy also holds the entry it carries.
  mkdir -p /tmp/appimage
  ( cd /tmp/appimage && /home/tester/Apps/Sidetone.AppImage --appimage-extract > extract.log 2>&1 )
  note "=== appimage entry: $(ls /tmp/appimage/squashfs-root/sidetone.desktop 2>/dev/null || echo MISSING)"
  RUN=(/home/tester/Apps/Sidetone.AppImage --appimage-extract-and-run)
else
  # All three packages install under /opt/sidetone.
  BIN=$(ls /opt/*/sidetone 2>/dev/null | head -1)
  RUN=("${BIN:-/usr/bin/sidetone}")
fi
note "=== launch ${RUN[*]}"
"${RUN[@]}" --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --remote-debugging-port=9222 > /tmp/app.log 2>&1 &
APP=$!

for _ in $(seq 1 90); do
  curl -sf --max-time 2 http://127.0.0.1:9222/json/list >/dev/null 2>&1 && break
  sleep 1
done
sleep 6

note "=== windows"
xwininfo -root -tree 2>/dev/null | grep -iE 'sidetone|soundboard' | head -3 || note "(no window matched)"

# The entry fields were checked at install time, and the AppImage carries its
# own. With the window up, the class it carries must match that entry, or the
# desktop cannot link the two.
if [ "$CASE" != appimage-update ] && [ "$CASE" != appimage-update-current ]; then
  if [ "$CASE" = appimage ]; then
    ENTRY=/tmp/appimage/squashfs-root/sidetone.desktop
  else
    ENTRY=/usr/share/applications/sidetone.desktop
  fi
  if bash /src/tests/containers/window-class-check.sh "$ENTRY" 2>&1 | tee -a "$OUT.log"; then
    echo '{"step":"window-class","ok":true}' >> "$RESULT"
  else
    echo '{"step":"window-class","ok":false}' >> "$RESULT"
  fi
fi

node /src/tests/containers/package-check.mjs version 9222 2>&1 | tee -a "$RESULT"
node /src/tests/containers/package-check.mjs check 9222 2>&1 | tee -a "$RESULT"

if [ "$CASE" = appimage-update ] || [ "$CASE" = appimage-update-current ]; then
  if [ "$CASE" = appimage-update-current ]; then
    running_app=/home/tester/Apps/Sidetone-prev.AppImage
  else
    running_app=/home/tester/Apps/Sidetone-1.0.8.AppImage
  fi
  note "=== before: version file $(sha512sum "$running_app" | cut -c1-32)"
  node /src/tests/containers/package-check.mjs download 9222 2>&1 | tee -a "$RESULT"
  note "=== downloaded: $(sha512sum "$running_app" | cut -c1-32) files=$(ls /home/tester/Apps | tr '\n' ' ')"
  node /src/tests/containers/package-check.mjs install 9222 2>&1 | tee -a "$RESULT"
  sleep 25
  note "=== after: $(sha512sum /home/tester/Apps/*.AppImage 2>/dev/null | cut -c1-32) files=$(ls /home/tester/Apps | tr '\n' ' ')"
  note "=== new app: $(pgrep -u tester -fc Sidetone 2>/dev/null || echo 0) process(es) from $(pgrep -u tester -fa Sidetone | head -1 | grep -o '/tmp/.mount[^/]*/[a-zA-Z]*' || echo none)"
  note "=== feed: $(ls "$FEED" | tr '\n' ' ')"
  # The updater replaces the file and restarts it. Wait for that app; if it does
  # not answer, start the file the update left behind, so the window class is
  # always read from the updated file.
  for _ in $(seq 1 30); do
    curl -sf --max-time 2 http://127.0.0.1:9222/json/list >/dev/null 2>&1 && break
    sleep 2
  done
  if curl -sf --max-time 5 http://127.0.0.1:9222/json/list >/dev/null 2>&1; then
    node /src/tests/containers/package-check.mjs version 9222 2>&1 | tee -a "$RESULT"
  else
    note "=== the restarted app did not answer; the updated file is started here"
    pkill -u tester -f '/Apps/Sidetone' >/dev/null 2>&1
    sleep 3
    newapp=$(ls -t /home/tester/Apps/*.AppImage 2>/dev/null | head -1)
    "$newapp" --no-sandbox --disable-gpu --disable-dev-shm-usage \
      --remote-debugging-port=9222 > /tmp/app-new.log 2>&1 &
    sleep 12
  fi
  # The window that the new file starts must name the same class as the entry
  # inside that file, or the desktop cannot link the two after an update.
  newapp=$(ls -t /home/tester/Apps/*.AppImage 2>/dev/null | head -1)
    if [ -n "$newapp" ] && (
      cd /tmp && rm -rf appimage-new && mkdir -p appimage-new \
        && cd appimage-new && "$newapp" --appimage-extract > /tmp/extract-new.log 2>&1
    ); then
      note "=== new appimage: $newapp"
      if bash /src/tests/containers/window-class-check.sh \
        /tmp/appimage-new/squashfs-root/sidetone.desktop 2>&1 | tee -a "$OUT.log"; then
        echo '{"step":"window-class","ok":true}' >> "$RESULT"
      else
        echo '{"step":"window-class","ok":false}' >> "$RESULT"
      fi
    else
      note "=== the new AppImage did not unpack: $newapp"
      echo '{"step":"window-class","ok":false}' >> "$RESULT"
    fi
fi

note "=== app log: updater, tray, login"
grep -hE '\[(updater|tray|login|fuse)\]' /tmp/sbdata/sidetone.log /home/tester/.config/Sidetone/sidetone.log 2>/dev/null | tail -20
note "=== app output (tail)"
tail -8 /tmp/app.log
cp /tmp/app.log "${OUT}-app.log" 2>/dev/null || true
cp /tmp/http.log "${OUT}-http.log" 2>/dev/null || true
cp /tmp/stalonetray.log "${OUT}-tray.log" 2>/dev/null || true
note "=== tray watcher"
head -5 /tmp/sni.log

if kill -0 "$APP" 2>/dev/null; then
  note "=== app still running"
  kill "$APP" 2>/dev/null
else
  note "=== app exited"
fi
