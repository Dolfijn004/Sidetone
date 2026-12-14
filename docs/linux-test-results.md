# Linux package test results

These runs used the 1.0.8 packages. The deb and rpm installed in `/opt/Sidetone` then; from
1.0.11 all three formats install in `/opt/sidetone`.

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

## Launcher entry, all three packages

Measured on the branch that fixed the entry, before 1.0.12 shipped. These numbers are not
from the 1.0.8 run above. The check reads the `StartupWMClass` row from this table.

Each package installs `/usr/share/applications/sidetone.desktop` and puts the icon that the
entry names in `/usr/share/icons/hicolor/512x512/apps/`. The test reads the entry back from
the installed package, runs `desktop-file-validate` on it, and starts the app two ways: with
the `Exec` line itself and with `gtk-launch sidetone`, which is what a menu does.

The `deb` and the `rpm` get their entry from `package.json` (`linux.desktop.entry`); the
Arch recipe writes its own. electron-builder always writes `Comment` from
`linux.description` and `Categories` from `linux.category`, so an entry that names those two
loses them.

| Check | Ubuntu 24.04, deb | Fedora 41, rpm | Arch, pacman |
| --- | --- | --- | --- |
| `Name` | `Sidetone` | same | same |
| `Exec` | `/opt/sidetone/sidetone` | same | same |
| `Icon` | `sidetone`, 512×512 PNG present | same | same |
| `Categories` | `AudioVideo;Audio;` | same | same |
| `StartupWMClass` | `Sidetone` | same | same |
| `desktop-file-validate` | OK | OK | OK |
| Start with `Exec` | window `Sidetone` 1200×820 | same | same |
| `gtk-launch sidetone` | window `Sidetone` 1200×820 | same | no window in this run |
| `WM_CLASS` | `"sidetone", "Sidetone"` | same | same |
| Sandbox helper | `-rwsr-xr-x` | same | same |

In that run the `WM_CLASS` matched `StartupWMClass=Sidetone`, so the desktop linked the
entry. The setuid bit on `chrome-sandbox` comes from the install script; without it a start
from the menu stops with `The SUID sandbox helper binary was found, but is not configured
correctly`, which the earlier test runs hid by starting the app with `--no-sandbox`.

The container needs `--privileged` for this check: without it the kernel refuses the
sandbox namespaces (`Failed to move to new namespace: ... Operation not permitted`) and the
app stops on any start, menu or not.

## Window association after 1.0.12

`package.json` sets `desktopName` to `sidetone.desktop` and turns on
`linux.syncDesktopName`. Electron then uses `app_id=sidetone` on Wayland. On X11 the window
class stays `Sidetone`, the app name, so all three entries keep `StartupWMClass=Sidetone` and
`package.json` names it so the generated entry cannot drift. 1.0.12 had `app_id=Sidetone`,
and Wayland could not match it to `sidetone.desktop`.

The menu entry side is checked on every release now: the release checks read `Name`,
`Categories` and `StartupWMClass` from the table above, compare them with the entry in the
deb, the rpm, the pacman package and the AppImage, and check the AppImage icon links.
`WM_CLASS` is checked on every release too: the Linux install test starts the deb, the rpm,
the pacman package and the AppImage under Xvfb, reads `WM_CLASS` from the running window and
compares the class string with `StartupWMClass` in the entry that the same file carries. The
AppImage is asked once more after its in-app update: the job downloads the AppImage of the
last release, starts it in a privileged container (the update needs a real FUSE mount),
points its feed at the new build, and checks the window class of the file the update leaves
behind. The four cases run at the same time, and the run page lists each case with the
window class it read; a case that fails shows its last lines there. The window that the menu
starts was measured once on a real GNOME desktop, on X11 and on Wayland; see "Real desktop
menu link" below.

## Real desktop menu link, Ubuntu 24.04.5 (2026-12-14)

This run used a real GNOME desktop, not Xvfb: an Ubuntu 24.04.5 LTS VM (VirtualBox 7.2,
GNOME Shell 46.0), logged in twice, once on X11 and once on Wayland. The file was
`Sidetone-1.0.15.deb` (87 MB, sha256 `ac4edbf9…`), installed with `apt-get install`.

The app was started with `gtk-launch sidetone`. That reads
`/usr/share/applications/sidetone.desktop` and runs its `Exec` line, the same file the GNOME
menu shows. `tests/desktop/menu-link-check.sh Sidetone-<version>.deb` installs that file with
`apt-get install` (sudo asks for the password), starts the app the same way and compares
the two class values.

| Check | X11 session | Wayland session |
| --- | --- | --- |
| Session | `type=x11`, display `:1` | `type=wayland`, display `:0` (XWayland) |
| Install | `apt-get install` exit 0, version 1.0.15 | the same install |
| Entry | `Name=Sidetone`, `Exec=/opt/sidetone/sidetone %U`, `StartupWMClass=Sidetone` | same |
| `desktop-file-validate` | ok | ok |
| Start from the entry | window titled `sidetone`, on screen | window titled `sidetone`, on screen |
| `WM_CLASS` | `"sidetone" "Sidetone"` | `"sidetone" "Sidetone"` |
| Link | the class equals `StartupWMClass=Sidetone` | the class equals `StartupWMClass=Sidetone` |
| Native Wayland app id | not used | `sidetone` |

On Wayland the window that the entry starts is an XWayland client, so it still has
`WM_CLASS`, and that class is what links it to the entry.

The native Wayland backend was run once by hand, because the entry's `Exec` line carries no
such flag:

```bash
WAYLAND_DEBUG=client /opt/sidetone/sidetone --ozone-platform=wayland
```

That window opens no X window (`xdotool search` finds none), so it has no `WM_CLASS`. The
window sends its own app id, and `WAYLAND_DEBUG=client` prints it:

```
-> xdg_toplevel#41.set_app_id("sidetone")
-> xdg_toplevel#41.set_title("Sidetone")
```

`sidetone` is the entry name without `.desktop`, the name that `desktopName` sets in
`package.json`. That is the rule a desktop uses to link a Wayland window to its menu entry.

## AppImage entry

The AppImage carries `sidetone.desktop` in its root, with `Exec=AppRun --no-sandbox %U`,
`Icon=sidetone` and `Categories=AudioVideo;Audio;`. `sidetone.png` and `.DirIcon` are
symlinks to `usr/share/icons/hicolor/512x512/apps/sidetone.png`, so a tool that copies the
entry and the icon (`AppImageLauncher`, `appimaged`) has both.

## AppImage update, Ubuntu 24.04

| Step | Result |
| --- | --- |
| Start | 1.0.8 from `/home/tester/Apps`, mode `appimage`, FUSE mount works |
| Check | `available`, `availableVersion` 1.0.9 from `latest-linux.yml` |
| Download | `ready`, progress 100% |
| Install | app quits, the file is replaced, a new app starts |
| Proof | only `Sidetone-1.0.9.AppImage` is left, its SHA-512 equals the feed file (`161f2d9c…`), and the new app runs |

## Not tested

- A real desktop session: only GNOME was run, once on X11 and once on Wayland on Ubuntu
  24.04.5. KDE, XFCE and every other distro still ran only on Xvfb.
- A desktop menu itself: the entry was started with `gtk-launch`, which reads the same file
  the GNOME menu shows. Clicking the icon in the app grid was not part of the run, and no
  other launcher (KDE, Walker, Rofi) was tried.
- The shell's own window list: `org.gnome.Shell.Introspect.GetWindows` answers only the
  desktop portals, so the app id above comes from the Wayland protocol and the link follows
  from the naming rule. No shell reply confirmed the match.
- openSUSE: the rpm installed on Fedora only.
- A visible tray icon on Debian (no `stalonetray` in its archive) and on a
  desktop that has no appindicator host.
- The AppImage update on Arch and Fedora, and on a machine where the AppImage
  file sits on a read-only or network path.
- The daemon that downloads `yt-dlp` at first use inside a package install.
- The FUSE banner on a real desktop without FUSE (only the code path is
  checked, not a run).
