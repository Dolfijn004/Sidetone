#!/bin/sh
# Sidetone can not see which package manager put it here, so it leaves a note.
set -e
mkdir -p /usr/share/sidetone
printf 'deb' > /usr/share/sidetone/installed-by
# A `sidetone` command, so the app starts from a terminal too.
ln -sfn /opt/Sidetone/sidetone /usr/bin/sidetone
exit 0
