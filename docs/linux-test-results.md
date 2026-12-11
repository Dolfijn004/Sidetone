# Linux package test results

These runs used the 1.0.8 packages. The deb and rpm installed in `/opt/Sidetone` then;
the next release uses `/opt/sidetone` for all three formats.

Four files come from one commit of `feat/linux-packages`:

| File | Size |
| --- | --- |
| `Sidetone-1.0.8.AppImage` | 106 MB |
| `Sidetone-1.0.8.deb` | 83 MB |
| `Sidetone-1.0.8.rpm` | 74 MB |
| `sidetone-1.0.8-1-x86_64.pkg.tar.zst` | 100 MB |

Build commands:

```bash
npm run dist:linux                      # AppImage, deb and rpm
npm run dist:linux:dir                  # release/linux-unpacked for Arch
docker run --rm -v "$PWD:/src" -v "$PWD/release:/out" \
  archlinux:latest bash /src/packaging/arch/build-in-container.sh
```

How the tests ran: a container per distro with Xvfb, the app started from the
installed path, a Chrome DevTools port to read the update panel, and a
session bus with `tests/containers/sni-watcher.py` as the tray host. Scripts:
`tests/containers/linux-packages.sh` (root) and `linux-packages-user.sh` /
`linux-packages-session.sh` (tray, app, update steps).

## Ubuntu 24.04, `.deb`

| Check | Result |
| --- | --- |
| Install | `apt install ./Sidetone-1.0.8.deb`, exit 0 |
| Install note | `/usr/share/sidetone/installed-by` = `deb` |
| Command | `/usr/bin/sidetone` (symlink from the install script) |
| Menu and icon | `sidetone.desktop`, 512×512 icon |
| Files | `/opt/Sidetone`, 272 MB on disk |
| Depends | `libgtk-3-0t64 | libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0t64, libuuid1, libsecret-1-0, libusb-1.0-0, libayatana-appindicator3-1, ffmpeg, espeak-ng` |
| Window | `Sidetone` 1200×820 on X11 |
| Tray | `[tray] ready` in the log, `REGISTER item=:1.6` on the session bus, icon window in stalonetray |
| Update | mode `package`, `sudo apt install --only-upgrade sidetone`, file `Sidetone-1.0.9.deb` |
| FUSE banner | not shown (correct: a package does not mount) |

## Debian 12, `.deb`

| Check | Result |
| --- | --- |
| Install | `apt install ./Sidetone-1.0.8.deb`, exit 0 |
| Install note | `deb` |
| Command, menu, icon | `/usr/bin/sidetone`, `.desktop`, icon present |
| Files | `/opt/Sidetone`, 272 MB |
| Window | yes, on X11 |
| Tray | `REGISTER item=:1.5` on the session bus |
| Update | mode `package`, `sudo apt install --only-upgrade sidetone`, file `Sidetone-1.0.9.deb` |

Not measured here: a stalonetray icon window. Debian 12 in this container has no
`stalonetray` package, so the proof is the registered tray item on the bus, not
a visible tray icon.

## Fedora (container: `fedora:41`), `.rpm`

| Check | Result |
| --- | --- |
| Install | `dnf install ./Sidetone-1.0.8.rpm`, exit 0 |
| Install note | `rpm` |
| Command, menu, icon | `/usr/bin/sidetone`, `.desktop`, icon present |
| Files | `/opt/Sidetone`, 272 MB |
| Requires | `gtk3, libnotify, nss, libXScrnSaver, libXtst, xdg-utils, at-spi2-core, libsecret, libusb1, (libayatana-appindicator-gtk3 or libayatana-appindicator3-1), (ffmpeg-free or ffmpeg), espeak-ng` |
| Window | yes, on X11 |
| Tray | `[tray] ready`, `REGISTER item`, icon window in stalonetray |
| Update | mode `package`, `sudo dnf upgrade --refresh sidetone`, file `Sidetone-1.0.9.rpm` |

## Arch Linux, `pacman`

| Check | Result |
| --- | --- |
| Build | `makepkg` in `archlinux:latest`, `Finished making: sidetone 1.0.8-1` |
| Install | `pacman -U ./sidetone-1.0.8-1-x86_64.pkg.tar.zst`, exit 0 |
| Install note | `pacman` |
| Command, menu, icon | `/usr/bin/sidetone`, `.desktop`, icon present |
| Files | `/opt/sidetone`, 272 MB |
| Window | yes, on X11 |
| Tray | `[tray] ready`, `REGISTER item=:1.6`, icon window in stalonetray |
| Update | mode `package`, `sudo pacman -Syu sidetone`, file `Sidetone-1.0.9-1-x86_64.pkg.tar.zst` |

## AppImage update, Ubuntu 24.04

| Step | Result |
| --- | --- |
| Start | 1.0.8 from `/home/tester/Apps`, mode `appimage`, FUSE mount works |
| Check | `available`, `availableVersion` 1.0.9 from `latest-linux.yml` |
| Download | `ready`, progress 100% |
| Install | app quits, the file is replaced, a new app starts |
| Proof | only `Sidetone-1.0.9.AppImage` is left, its SHA-512 equals the feed file (`161f2d9c…`), and the new app runs |

## Not tested

- A real desktop session: GNOME, KDE, XFCE and Wayland. Every run used Xvfb.
- openSUSE: the rpm installed on Fedora only.
- A visible tray icon on Debian (no `stalonetray` in its archive) and on a
  desktop that has no appindicator host.
- The AppImage update on Arch and Fedora, and on a machine where the AppImage
  file sits on a read-only or network path.
- The daemon that downloads `yt-dlp` at first use inside a package install.
- The FUSE banner on a real desktop without FUSE (only the code path is
  checked, not a run).
