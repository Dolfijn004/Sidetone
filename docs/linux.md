# Sidetone on Linux

Sidetone runs on Linux from a distro package, from the AppImage, or from the source tree.
Everything that works on Windows works here too, except Chromium's "System audio" capture
and a tested Stream Dock. The first has a Linux replacement and the deck page ships, but no
deck was tested on Linux.

Tested on Debian 12 (bookworm), Ubuntu 24.04, Fedora 41 and Arch Linux: the build and the
unit tests on Xvfb/X11, then the installed package with a null sink and a tray host. The
measurements are in [Tested behaviour](#tested-behaviour) and per distro in
[linux-test-results.md](linux-test-results.md).

## Install the system packages

Sidetone itself needs no extra libraries beyond what Electron wants. The deck page uses
`libusb-1.0-0`, which most desktops already have. The link importer needs `ffmpeg`, text
to speech needs `espeak-ng`, and the tray needs an appindicator library on most desktops.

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

## Install a package

Every release carries three Linux packages and the AppImage, all built from one commit:

| File | For | Install |
| --- | --- | --- |
| `Sidetone-<version>.deb` | Debian 12, Ubuntu 24.04 and newer | `sudo apt install ./Sidetone-<version>.deb` |
| `Sidetone-<version>.rpm` | Fedora, openSUSE | `sudo dnf install ./Sidetone-<version>.rpm` |
| `sidetone-<version>-1-x86_64.pkg.tar.zst` | Arch Linux | `sudo pacman -U ./sidetone-<version>-1-x86_64.pkg.tar.zst` |
| `Sidetone-<version>.AppImage` | one file, no install | see [AppImage](#appimage) |

The package installs itself in `/opt/sidetone` and adds a menu entry, an icon and a
`sidetone` command. The package manager also installs what the app uses: the appindicator
library for the tray, `ffmpeg` for link import and `espeak-ng` for text to speech.

### Start it from a launcher

The package writes `/usr/share/applications/sidetone.desktop` and
`/usr/share/icons/hicolor/512x512/apps/sidetone.png`, so Sidetone shows up in GNOME, KDE,
Walker, Rofi, dmenu and any other launcher that reads the XDG menu. The entry starts
`/opt/sidetone/sidetone`, the same program as the `sidetone` command. Nothing else is
needed, and no launcher has to be told about it.

**FUSE is not a dependency of these packages.** A package runs from disk, so nothing
mounts and FUSE is never needed. Only the AppImage mounts itself, and the banner it shows
names the FUSE package for your distro.

## Build and run

```bash
npm install
npm start          # build and open the app
npm test           # build and run the unit tests
npm run typecheck  # types only
```

## Build the packages

The same commit makes all four files. Tools: Node.js 20 or newer, and on the build host
`rpm`, `fakeroot` and `binutils` (for `ar`) plus `xz-utils` for the deb and the rpm
(`sudo apt install rpm fakeroot binutils xz-utils`, or `sudo dnf install rpm-build binutils
xz`). `package.json` also needs `homepage`, `deb.maintainer` and `rpm.maintainer`: without
them electron-builder stops at the deb or the rpm, and the deb maintainer does not count for
the rpm. Arch's `makepkg` only exists on Arch, so that step runs in an
`archlinux` container.

```bash
npm run dist:linux        # release/: AppImage, .deb and .rpm
npm run dist:linux:dir    # release/linux-unpacked only, the input for the Arch package
npm run package:arch      # Arch package, on Arch with base-devel
```

Without Arch at hand, the container does the same thing:

```bash
docker run --rm -v "$PWD:/src" -v "$PWD/release:/out" \
  archlinux:latest bash /src/packaging/arch/build-in-container.sh
```

`packaging/arch/build.sh` packs `release/linux-unpacked`, fills the version and the two
checksums into `packaging/arch/PKGBUILD.in`, and runs `makepkg`. The result is
`release/sidetone-<version>-1-x86_64.pkg.tar.zst`. Nothing in the recipe needs the network:
the archive is the app that electron-builder already built, so all four files come from one
commit.

A push to `main` with a new version, and a `v*` tag, build the packages and add them to the
release. A pull request runs the Windows check only. A manual run builds every file and
uploads nothing; `RELEASING.md` has the steps (`.github/workflows/release-checks.yml`).

## What is in the package

| Part | Where it comes from | Why |
| --- | --- | --- |
| Electron, Chromium, the app, the deck driver | inside the package | already in every build |
| Tray library | package dependency | Electron loads the system appindicator at runtime. One copy per distro is smaller and safer than a bundled copy. `libayatana-appindicator3-1` on Debian and Ubuntu, `libayatana-appindicator` on Arch, `libayatana-appindicator-gtk3` on Fedora, `libayatana-appindicator3-1` on openSUSE |
| `ffmpeg` | package dependency | a static build adds about 80 MB to every file and its GPL needs a license and source offer in the release (`RELEASING.md`). Every distro ships `ffmpeg`; Fedora names it `ffmpeg-free` |
| `espeak-ng` and its voices | package dependency | the voices are a data folder plus shared libraries. A copy taken from the build host breaks on another glibc |
| `yt-dlp` | the app downloads it on first use | it is a per-platform binary that changes often; this is already the rule for Windows |

The deb and the rpm name FUSE-free dependencies on purpose: only the AppImage mounts a
file system.

The library lives in `~/.config/Sidetone` (`library.json`, `sounds/`, `covers/`,
`sidetone.log`). Set `SIDETONE_USER_DATA=/tmp/sb-test` to use a throwaway folder, which
also stops the app from touching your real "start at login" entry.

## Sound and the virtual cable

Sounds play on the standard output by default. For Discord or a game you need a virtual
sink, which is the Linux version of VB-CABLE. The app makes one at start when it is missing:

```bash
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard
```

That sink is called `Soundboard`. The app runs this command itself on start when no sink
with that name exists, and writes the result to `sidetone.log`. If the sink is still
missing, press **Create audio sink** in **Audio routing**; that runs the command again.
Without `pactl` (from `pulseaudio-utils` or `pipewire-pulse`) it skips the step and the
cable steps below still work by hand.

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
| Deck page (Ajazz Stream Dock AKP03E) | page included; needs `libusb-1.0-0`; no deck tested |
| Recording (mic, line-in, monitor source) | yes |
| Recording "System audio" as on Windows | no, use a monitor source |
| Link import (yt-dlp + ffmpeg) | yes, `yt-dlp_linux` and the system `ffmpeg` |
| Text to speech | yes, through `espeak-ng` |
| In-app updates | the AppImage replaces itself; a package names the new file and the command |
| `.deb` for Debian and Ubuntu | yes, `npm run dist:linux` |
| `.rpm` for Fedora and openSUSE | yes, `npm run dist:linux` |
| Arch package (`.pkg.tar.zst`) | yes, `npm run package:arch` |
| AppImage | yes, `npm run dist:linux` |

## Known limits

- **Wayland.** Global hotkeys are an X11 feature. On a Wayland session Electron runs
  through XWayland and hotkeys mostly work, but a native Wayland session cannot grab keys
  from other windows. The app warns when a hotkey cannot be registered.
- **Tray.** GNOME needs the AppIndicator extension. Without an appindicator host the tray
  icon never appears, and **close to tray** then hides the window with no way back except
  the **Show window** hotkey or a restart.
- **Text to speech** uses the voices of `espeak-ng`, not the system speech service. Without
  the package the panel says so and the line cannot be generated.
- **Updates.** The AppImage replaces its own file; a package install hands the command to
  the package manager. A source run says so in the panel. See [Updates](#updates).
- **Start at login.** The entry in `~/.config/autostart` points at the AppImage or source
  path. If you move that file, tick the setting off and on again.

## Tested behaviour

This part is not a build check: the app ran with a real X server, a PulseAudio null sink,
a tray host and a debug port, and the tests captured the sink monitor to measure what came
out. Tones are 2 s sine waves at -6.0 dBFS; the 12 s track is 550 Hz.

### Start up

| Run | Distro | Window | Pads | Hotkeys registered |
| --- | --- | --- | --- | --- |
| Source (`npm run build`, `electron .`) | Ubuntu 24.04 | `Sidetone` 1200x820, title `Sidetone` | 3 | 4 of 4 |
| Source | Arch Linux | `Sidetone` 1200x820 | 3 | 4 of 4 |
| AppImage, FUSE mount | Ubuntu 24.04 | `Sidetone` 1200x820 | 3 | 4 of 4 |
| AppImage, `APPIMAGE_EXTRACT_AND_RUN=1` | Ubuntu 24.04 | `Sidetone` 1200x820 | 3 | 4 of 4 |
| AppImage, FUSE mount | Arch Linux | `Sidetone` 1200x820 | 3 | 4 of 4 |
| AppImage, `APPIMAGE_EXTRACT_AND_RUN=1` | Arch Linux | `Sidetone` 1200x820 | 3 | 4 of 4 |

No run logged a crash. `window.api.getHotkeyFailures()` returned `[]` on every X11 run,
and the app log showed `[audio] virtual sink Soundboard is present` and `[tray] ready`.

### Soundboard

Each row is one recorded capture of `Soundboard.monitor`, played through the pads of the
running app (real mouse clicks, not a library call).

| Test | Ubuntu 24.04 | Arch Linux |
| --- | --- | --- |
| One pad, 440 Hz, volume 100% | 2.00 s of signal, peak -4.9 dBFS, 440 Hz level 0.57 | 2.00 s, -4.9 dBFS, 0.57 |
| One pad, 880 Hz, volume 50% | 2.00 s, peak -10.9 dBFS, 880 Hz level 0.29 | 2.00 s, -10.9 dBFS, 0.29 |
| Two pads at once (440 + 880) | 2.17 s, peak -1.4 dBFS, levels 0.52 and 0.26 | 2.41 s, -1.9 dBFS, levels 0.34 and 0.24 |
| 12 s track, stopped after 2.5 s | 2.62 s of signal, 550 Hz level 0.55 | 2.66 s, 0.55 |

The 50% pad is exactly 6.0 dB below the 100% pad, and the 12 s track stops when **Stop
all** is pressed instead of running to the end. Two pads together show both frequencies in
one capture. A -6.0 dBFS file arrives at -4.9 dBFS, because the Web Audio path and the
limiter add about 1 dB; every run reproduces that same number.

The AppImage gives the same result: 2.00 s and -4.9 dBFS for one pad, both frequencies for
two pads, on Ubuntu (mount and extract) and on Arch (mount and extract).

### Spotify link import

A real link, `https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT`, pasted into the
**Import from link** panel of the running app:

| Step | Ubuntu 24.04 | Arch Linux |
| --- | --- | --- |
| Panel reads the link | `Never Gonna Give You Up`, `Rick Astley · 3:34`, 1 track | same |
| **Find matches** | `Found a match for 1 of 1 track`, 5 YouTube results | same |

No Spotify client is needed. The importer reads the public Spotify page and then searches
YouTube with yt-dlp, so the test machine had no Spotify installed. As a control the
test placed a fake `spotify` program first in `PATH`: after a full preview and search it had
been called 0 times.

### Hotkeys and tray

| Test | Result |
| --- | --- |
| `Control+1` while another window has focus | pad 440 plays: 2.00 s, 0.57 at 440 Hz, on Ubuntu and Arch |
| Tray item on the session bus | `Id=chrome_status_icon_1`, `Status=Active`, title empty in the bus answer |

`stalonetray` was the tray host and a small StatusNotifierWatcher owned
`org.kde.StatusNotifierWatcher`; the app registered its icon by itself and the hotkey fired
while `stalonetray` held the keyboard focus, so the shortcut is global and not tied to the
window.

### Wayland

Ubuntu 24.04 under a headless Weston 13 (`--backend=headless-backend.so`), app started
with `--ozone-platform=wayland`:

| Test | Result |
| --- | --- |
| Window | renders, 3 pads, `Sidetone` title |
| Pad audio | 2.07 s, -4.9 dBFS, 440 Hz; two pads give both tones |
| 12 s track stopped | 2.94 s |
| Global hotkeys | **not available**: all four accelerators failed to register |

The app reports this itself: the window shows `hotkeys unavailable. Stop everything
(Control+Alt+Escape), Tone 440 (Control+1), …`. Global hotkeys need X11 key grabs, and
Electron 33 has no Wayland global-shortcut path. Run the session through XWayland when you
need the hotkeys; the pads and the rest of the app work on Wayland.

### Deck

The Deck page ships in the Linux build from 1.0.8. It needs `libusb-1.0-0`, which most
desktops already have; without it the page says **No deck**. No deck was tested on Linux,
so the key, side-key and encoder mapping is unconfirmed there.

![Three pads and a playing pad on Ubuntu 24.04](linux-screenshots/linux-ubuntu-soundboard.png)
![The same three pads on Arch Linux](linux-screenshots/linux-arch-soundboard.png)
![A Spotify link read in the panel on Ubuntu 24.04](linux-screenshots/linux-ubuntu-spotify.png)
![Five YouTube matches for the Spotify track on Ubuntu 24.04](linux-screenshots/linux-ubuntu-spotify-matches.png)
![Five YouTube matches for the Spotify track on Arch Linux](linux-screenshots/linux-arch-spotify-matches.png)
![The app under Wayland with the hotkey warning at the bottom](linux-screenshots/linux-ubuntu-wayland.png)

### Test harness

The scripts are in `tests/containers`:

```bash
docker build -f tests/containers/Dockerfile.ubuntu -t sbl-ubuntu tests/containers
docker build -f tests/containers/Dockerfile.arch   -t sbl-arch   tests/containers

docker run --rm -e DISTRO=ubuntu -e TARGET=source -e PHASE=full \
  -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/linux-functional.sh

docker run --rm --privileged --device /dev/fuse -e DISTRO=ubuntu \
  -e TARGET=appimage -e FUSE_MODE=mount -e APPIMAGE=/out/Sidetone-<version>.AppImage \
  -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/linux-functional.sh

docker run --rm -e DISTRO=ubuntu -e TARGET=source -e PHASE=wayland \
  -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/linux-wayland.sh
```

`linux-functional.sh` starts Xvfb, PulseAudio with a `Soundboard` null sink, seeds three
tones and a library, starts a tray host and a StatusNotifierWatcher, launches the app with
`--remote-debugging-port`, and runs `drive-app.mjs`. That script clicks the pads and
the link panel through the DevTools protocol, records the sink monitor with `parecord`, and
measures length, peak, RMS and the level at 440, 550 and 880 Hz with
`audio-fixture.py`. Every run writes the captures and a `-results.json` to `out/`.

Every number above comes from `docs/linux-test-results/<run>.json`, the file the test wrote
during that run; the constants and the measurements are in `audio-fixture.py`.

What the harness does not cover: a real GNOME or KDE session, a physical microphone, a
real deck, and the Windows build.

## AppImage

`npm run dist:linux` builds `release/Sidetone-<version>.AppImage` next to the deb and the
rpm. The file carries Electron, so the target machine needs no Node.js. It is the same
version and name as the Windows installer.

```bash
chmod +x Sidetone-<version>.AppImage
./Sidetone-<version>.AppImage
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
APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-<version>.AppImage
```

When FUSE is missing, the app shows a banner with the package names above as soon as it
runs, and writes `[fuse] libfuse.so.2 or /dev/fuse is missing` to `sidetone.log`.

The app writes to `~/.config/Sidetone` and creates the `Soundboard` sink on start, exactly
like the source build.

The AppImage carries a `sidetone.desktop` and a `sidetone.png` of its own. A tool that
integrates AppImages (`AppImageLauncher`, `appimaged`, or a desktop that does it itself)
takes those and adds the entry to the menu. Without such a tool the file stays a file: no
entry appears, and you start it with `./Sidetone-<version>.AppImage` or the path you chose.
Install a package if you want a menu entry without an extra tool.

## Updates

How an update arrives depends on how this copy was installed:

| Copy | What the panel does |
| --- | --- |
| Windows installer | downloads and replaces itself; this did not change |
| AppImage | downloads the new AppImage, checks it, and swaps it in when you quit |
| `.deb`, `.rpm`, pacman | names the new release file and gives the command, for example `sudo apt install --only-upgrade sidetone`, `sudo dnf upgrade --refresh sidetone` or `sudo zypper update sidetone` |
| source run | says that this copy comes from the checkout |

The app knows its own kind from `APPIMAGE` or from `/usr/share/sidetone/installed-by`,
which the packages write. The panel never writes into `/opt`; the package manager owns
those files.

The AppImage downloads `latest-linux.yml` from the release and compares the SHA-512 in it
with the new file before replacing anything, so a half download never overwrites a working
app. The old file is kept as `<name>.old` until the new one starts.

A package install only reads the version in the release and the list of files. It never
downloads or installs anything itself, because `apt`, `dnf`, `zypper` and `pacman` are the only
ones allowed to change `/opt`.

For a test or a local mirror, `SIDETONE_UPDATE_URL` points the AppImage at another folder
with the release files and `latest-linux.yml`; `SIDETONE_UPDATE_FEED` points a package
install at another release JSON.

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
in the window. The `29 pass` numbers are from the 1.0.8 runs; the test suite has grown
since then, so a new run reports more tests.

```bash
docker build -t sbl-ubuntu -f tests/containers/Dockerfile.ubuntu tests/containers
docker run --rm -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/build-appimage.sh
docker run --rm -e DISTRO=ubuntu -v "$PWD":/src:ro -v "$PWD/out":/out sbl-ubuntu \
  bash /src/tests/containers/test-appimage.sh /out/Sidetone-<version>.AppImage
```

The screenshots below are from those runs:

![The sounds view on Debian 12](linux-screenshots/debian.png)
![The sounds view on Ubuntu 24.04](linux-screenshots/ubuntu.png)
![The sounds view on Arch Linux](linux-screenshots/arch.png)
![The AppImage on Ubuntu 24.04 with FUSE](linux-screenshots/ubuntu-appimage-fuse.png)
![The AppImage on Ubuntu 24.04 without FUSE, with the banner](linux-screenshots/ubuntu-appimage-nofuse.png)
![The AppImage on Arch Linux with FUSE](linux-screenshots/arch-appimage-fuse.png)
![The AppImage on Arch Linux without FUSE, with the banner](linux-screenshots/arch-appimage-nofuse.png)
