#!/bin/sh
# The note tells the app which package manager installs its updates.
mkdir -p /usr/share/sidetone
printf 'rpm' > /usr/share/sidetone/installed-by
ln -sfn /opt/sidetone/sidetone /usr/bin/sidetone
# Chromium refuses to start when its sandbox helper is not setuid root.
chmod 4755 /opt/sidetone/chrome-sandbox
exit 0
