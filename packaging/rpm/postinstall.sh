#!/bin/sh
# The note tells the app which package manager installs its updates.
mkdir -p /usr/share/sidetone
printf 'rpm' > /usr/share/sidetone/installed-by
ln -sfn /opt/Sidetone/sidetone /usr/bin/sidetone
exit 0
