#!/usr/bin/env bash
# Container entrypoint, run as root: Xvfb, a virtual PulseAudio sink, and a writable copy of the repo.
set -uo pipefail
rm -rf /work
mkdir -p /work /tmp/sbdata /out
cp -a /src/. /work/
cp /src/tests/containers/test-user.sh /src/tests/containers/sink-check.js /src/tests/containers/sink.html /out/
chmod +x /out/test-user.sh
chown -R tester /work /out /tmp/sbdata

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2

# The same shape as VB-Cable: a sink that voice-chat apps can record from.
su - tester -c 'pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1; sleep 1; pactl load-module module-null-sink sink_name=Soundboard sink_properties=device.description=Soundboard; pactl list short sinks' || echo "PULSE-SETUP-FAILED"
su - tester -c "DISTRO=${DISTRO:-unknown} /out/test-user.sh"
echo "=== can Chromium select the virtual sink?"
su - tester -c 'cd /work && DISPLAY=:99 node_modules/.bin/electron /out/sink-check.js --no-sandbox --disable-gpu 2>&1 | grep -E "SINK-CHECK|Error"'
