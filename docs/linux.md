# Sidetone on Linux

Sidetone runs on Linux from source or from the AppImage. Everything that works on Windows
works here too, except the in-app updater and Chromium's "System audio" capture. Both have
a Linux replacement; see below.

Tested on Debian 12 (bookworm), Ubuntu 24.04 and Arch Linux with Xvfb and X11.

## Install the system packages

Sidetone itself needs no extra libraries beyond what Electron wants. The link importer
needs `ffmpeg`, text to speech needs `espeak-ng`, and the tray needs an appindicator
library on most desktops.

Debian 12 / Ubuntu 24.04:

```bash
sudo apt install ffmpeg espeak-ng libayatana-appindicator3-1 \
  libgtk-3-0 libnss3 libasound2 libxss1 libgbm1 libxtst6 libx11-xcb1 libdrm2 \
  libatk1.0-0 libatk-bridge2.0-0 libcups2 libxcomposite1 libxdamage1 libxfixes3 \
  libxrandr2 libpango-1.0-0 libcairo2 libxkbcommon0
```

On Ubuntu 24.04 the same packages are named `libgtk-3-0t64`, `libasound2t64`,
`libatk1.0-0t64`, `libatk-bridge2.0-0t64` and `libcups2t64`. `apt` accepts the names above
on a normal desktop because the non-t64 packages are still installed there.

Arch and derivatives:

```bash
sudo pacman -S ffmpeg espeak-ng libayatana-appindicator gtk3 nss alsa-lib libxss \
  mesa libxtst libx11 libdrm atk at-spi2-atk cups libxcomposite libxdamage \
  libxfixes libxrandr pango cairo libxkbcommon
```

Node.js 20 or newer is required. Debian 12 ships 18, so use NodeSource, `nvm` or the
official tarball there.

On Arch, npm 12 skips Electron's binary download and its own installer stops without
extracting anything, so `npm start` says "Electron failed to install correctly". Fetch the
release zip yourself once:

```bash
version=$(node -p "require('./node_modules/electron/package.json').version")
rm -rf node_modules/electron/dist
curl -fsSL -o /tmp/electron.zip \
  "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip"
unzip -q /tmp/electron.zip -d node_modules/electron/dist
printf electron > node_modules/electron/path.txt
```

## Build and run

```bash
npm install
npm start          # build and open the app
npm test           # build and run the unit tests
npm run typecheck  # types only
```

The library lives in `~/.config/Sidetone` (`library.json`, `sounds/`, `covers/`,
`sidetone.log`). Set `SIDETONE_USER_DATA=/tmp/sb-test` to use a throwaway folder, which
also stops the app from touching your real "start at login" entry.

## Sound and the virtual cable

Sounds play on the standard output by default. For Discord or a game you need a virtual
sink, which is the Linux version of VB-Cable. The app makes one at start when it is missing:

```bash
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard
```

That sink is called `Soundboard`. The app runs this command itself on start when no sink
with that name exists, and writes the result to `sidetone.log`. Without `pactl` (from
`pulseaudio-utils` or `pipewire-pulse`) it skips the step and the cable steps below still
work by hand.

- Soundboard → **Audio routing** → **Soundboard output**: pick `Soundboard`, or press
  **Use cable**.
- **Local output** stays on your headphones.
- In Discord or the game, set the input device to `Monitor of Soundboard`.

The sink lasts until you log out. To make it permanent with PipeWire, add a drop-in:

```bash
mkdir -p ~/.config/pipewire/pipewire.conf.d
cat > ~/.config/pipewire/pipewire.conf.d/10-soundboard-sink.conf <<'EOF'
context.objects = [
  { factory = adapter
    args = {
      factory.name     = support.null-audio-sink
      node.name        = "Soundboard"
      node.description = "Soundboard"
      media.class     = Audio/Sink
      object.linger    = true
      audio.position   = [ FL FR ]
    }
  }
]
EOF
```

With plain PulseAudio, add the same `pactl load-module` line to your session autostart.

Device names come straight from PulseAudio or PipeWire, so any sink that exists works:
`setSinkId` in Chromium uses the sink name. This was checked in a container with a null
sink (`tests/containers/sink-check.js`).

## Microphone passthrough

Same as Windows. Pick your microphone under **Microphone**, tick **Pass my mic through to
the soundboard output**, and Discord only listens to the monitor of the virtual sink.

## Recording

Microphones, line-in and any PulseAudio/PipeWire source work, including the monitor of a
virtual sink, so you can record system audio on Linux: pick `Monitor of <sink>` in the
**Record** panel.

Chromium captures the computer's own output only on Windows. That is why the
**System audio (what you hear)** entry of the record list is hidden on Linux.

## What works

| Feature | Linux |
| --- | --- |
| Playback, per-pad routing, volume, trim, loop, fade, normalize | yes |
| Two outputs (board + local monitor) through `setSinkId` | yes, PulseAudio/PipeWire sink names |
| Virtual cable | a null sink or loopback sink; see above |
| Microphone passthrough and ducking | yes |
| Global hotkeys | yes on X11; see the Wayland note |
| Tray icon, close to tray, start at login | yes, with an appindicator host |
| Recording (mic, line-in, monitor source) | yes |
| Recording "System audio" as on Windows | no, use a monitor source |
| Link import (yt-dlp + ffmpeg) | yes, `yt-dlp_linux` and the system `ffmpeg` |
| Text to speech | yes, through `espeak-ng` |
| In-app updates | no; update from source or from your distro |
| AppImage | yes, `npm run dist:linux` |
| `.deb`, `.rpm`, a package-manager install | not built yet |

## Known limits

- **Wayland.** Global hotkeys are an X11 feature. On a Wayland session Electron runs
  through XWayland and hotkeys mostly work, but a native Wayland session cannot grab keys
  from other windows. The app warns when a hotkey cannot be registered.
- **Tray.** GNOME needs the AppIndicator extension. Without an appindicator host the tray
  icon never appears, and **close to tray** then hides the window with no way back except
  the **Show window** hotkey or a restart.
- **Text to speech** uses the voices of `espeak-ng`, not the system speech service. Without
  the package the panel says so and the line cannot be generated.
- **Updates.** The updater replaces the NSIS installer only. The panel shows that in-app
  updates are unavailable.

## AppImage

`npm run dist:linux` builds `release/Sidetone-<version>.AppImage` with electron-builder. The
file carries Electron, so the target machine needs no Node.js. It is the same version and
name as the Windows installer.

```bash
chmod +x Sidetone-1.0.6.AppImage
./Sidetone-1.0.6.AppImage
```

**FUSE is required.** The AppImage mounts itself with FUSE, and the package has a different
name per distro:

| Distro | Packages | Install |
| --- | --- | --- |
| Ubuntu 24.04 | `libfuse2t64` and `fuse` | `sudo apt install libfuse2t64 fuse` |
| Debian 12 | `fuse` (pulls `libfuse2`) | `sudo apt install fuse` |
| Arch Linux | `fuse2` | `sudo pacman -S fuse2` |

The library alone is not enough: the AppImage runtime also calls `fusermount`, which comes
from the `fuse` package on Debian and Ubuntu and from `fuse2` on Arch.

Without FUSE the AppImage stops before the window opens. The fallback unpacks it to a
temporary folder instead, needs no package and starts slower:

```bash
APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-1.0.6.AppImage
```

When FUSE is missing, the app shows a banner with the package names above as soon as it
runs, and writes `[fuse] libfuse.so.2 or /dev/fuse is missing` to `sidetone.log`.

The app writes to `~/.config/Sidetone` and creates the `Soundboard` sink on start, exactly
like the source build. There is no `.deb`, no `.rpm` and no AppImage desktop integration:
the file is meant to run from wherever you put it.

## Container test

The whole app was built and started headless in three containers. From the repo root:

```bash
docker build -f tests/containers/Dockerfile.debian -t sbl-debian tests/containers
docker build -f tests/containers/Dockerfile.ubuntu -t sbl-ubuntu tests/containers
docker build -f tests/containers/Dockerfile.arch   -t sbl-arch   tests/containers

for image in sbl-debian sbl-ubuntu sbl-arch; do
  distro=${image#sbl-}
  docker run --rm -e DISTRO="$distro" \
    -v "$PWD":/src:ro -v "$PWD/out":/out \
    "$image" bash /src/tests/containers/setup-root.sh
done
```

`setup-root.sh` copies the repo, starts Xvfb and a `Soundboard` null sink, then runs
`npm ci`, `npm run typecheck`, `npm test`, launches the app, and saves a screenshot to
`out/<distro>-app.png`. `test-user.sh` prints the app log; `sink-check.js` proves Chromium
can list and select the virtual sink.

All three runs passed `npm run typecheck`, `npm test` and the sink check, kept the window at
1200x820 with the tray ready, and left the app running:

| Distro | Node | Window | Tray | Sink check |
| --- | --- | --- | --- | --- |
| Debian 12 | 20.18.1 | `0x200003 "Sidetone"` | ready | selects `Soundboard` |
| Ubuntu 24.04 | 20.18.1 | `0x200003 "Sidetone"` | ready | selects `Soundboard` |
| Arch Linux | 26.15.0 | `0x200003 "Sidetone"` | ready | selects `Soundboard` |

The built AppImage was tested twice per distro: with the FUSE mount, and with
`APPIMAGE_EXTRACT_AND_RUN=1` for the machines that have no FUSE. Both runs made the
`Soundboard` sink itself, showed the window and the tray, and `npm test` passed in the same
container:

| Distro | FUSE | Window | Tray | Sink created | `npm test` |
| --- | --- | --- | --- | --- | --- |
| Ubuntu 24.04 | yes (`libfuse2t64` + `fuse`) | `0x200003 "Sidetone"` | ready | `Soundboard` | 29 pass, 0 fail |
| Ubuntu 24.04 | no (`/dev/fuse` absent) | `0x200003 "Sidetone"` + banner | ready | `Soundboard` | 29 pass, 0 fail |
| Arch Linux | yes (`fuse2`) | `0x200003 "Sidetone"` | ready | `Soundboard` | 29 pass, 0 fail |
| Arch Linux | no (`/dev/fuse` absent) | `0x200003 "Sidetone"` + banner | ready | `Soundboard` | 29 pass, 0 fail |

The runs without `/dev/fuse` used `APPIMAGE_EXTRACT_AND_RUN=1` and logged
`[fuse] libfuse.so.2 or /dev/fuse is missing`; the banner with the package names appeared
in the window.

```bash
docker build -t sbl-ubuntu -f tests/containers/Dockerfile.ubuntu tests/containers
docker run --rm -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/build-appimage.sh
docker run --rm -e DISTRO=ubuntu -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/test-appimage.sh /out/Sidetone-1.0.5.AppImage
```

The screenshots below are from those runs:

![The sounds view on Debian 12](linux-screenshots/debian.png)
![The sounds view on Ubuntu 24.04](linux-screenshots/ubuntu.png)
![The sounds view on Arch Linux](linux-screenshots/arch.png)
![The AppImage on Ubuntu 24.04 with FUSE](linux-screenshots/ubuntu-appimage-fuse.png)
![The AppImage on Ubuntu 24.04 without FUSE, with the banner](linux-screenshots/ubuntu-appimage-nofuse.png)
![The AppImage on Arch Linux with FUSE](linux-screenshots/arch-appimage-fuse.png)
![The AppImage on Arch Linux without FUSE, with the banner](linux-screenshots/arch-appimage-nofuse.png)
