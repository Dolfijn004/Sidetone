#!/bin/sh
rm -f /usr/bin/sidetone
rm -f /usr/share/sidetone/installed-by
rmdir /usr/share/sidetone 2>/dev/null || true
exit 0
