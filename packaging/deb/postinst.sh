#!/bin/sh
# Sidetone can not see which package manager put it here, so it leaves a note.
set -e
mkdir -p /usr/share/sidetone
printf 'deb' > /usr/share/sidetone/installed-by
# A `sidetone` command, so the app starts from a terminal too.
ln -sfn /opt/sidetone/sidetone /usr/bin/sidetone
# Chromium refuses to start when its sandbox helper is not setuid root.
chmod 4755 /opt/sidetone/chrome-sandbox
exit 0
