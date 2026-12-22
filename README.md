# Sidetone

Sidetone is the new name of Soundboard, from version 1.0.4. Your sounds, settings and
hotkeys stay where they are; only the name, the window and the installer file change.

A soundboard for playing clips into Discord, games or voice chat, with global hotkeys,
per-sound routing and microphone passthrough.

**Windows 10 or 11, 64-bit**, and **Linux** (Debian/Ubuntu, Fedora/openSUSE, Arch and
derivatives) as a distro package, an AppImage or from source. Sidetone is free software
under the GNU General Public License, version 3. The Windows installer is not signed with
a commercial certificate.

## Features

- **Play anywhere** — send clips to Discord, a game or voice chat through a virtual audio
  cable, to your headphones, or to both at once, with per-sound output routing.
- **VB-CABLE install** — on Windows, one button in **Audio routing** downloads VB-Audio's
  own package and runs its signed setup. Linux makes its own virtual sink with one button.
- **Link download** — paste a YouTube or other supported link, preview the track, and save
  it as MP3, WAV or the best original audio (M4A when offered) straight into the library.
  The track keeps its source link and fetches the site's thumbnail as cover art. The
  download tools are fetched once, and yt-dlp can be updated from the same panel.
- **Spotify import** — paste an `open.spotify.com` track, album or playlist link in the same
  panel. Sidetone reads the title, artist, album and cover from Spotify, then finds each
  track with yt-dlp so you can pick the right result and import it. Spotify does not allow
  downloading its own audio, so the sound comes from the matching public track. No Spotify
  account is needed.
- **Global hotkeys** — trigger pads and stop everything while another app is focused.
- **Stream Deck and Stream Dock** — a **Deck** page for 31 models from Ajazz/Mirabox and
  Elgato, including the Ajazz AKP03E (the only model tried on a real deck). Screen keys,
  side keys and encoder presses each take one sound. Hold a key to repeat it, and press
  again to stop. The screen keys sit on pages, with a fixed navigation bar on the deck
  itself and folders for your own sounds. A key for a sound with cover art shows the cover
  full bleed with the name on a dark strip; other keys keep the emoji and colour. The deck
  stays off until you turn it on.
- **Mic passthrough** — mix your microphone into the same cable, so others hear you and the
  sounds through one input.
- **Recording** — capture a microphone, the cable or Windows system audio, including one
  stereo channel, and save straight to a pad.
- **Sound editor** — volume, hotkey, trim, loop, fade, per-pad overlap/restart/exclusive
  playback and routing, plus favorites and collections. The preview keeps playing while
  you change volume, speed, fades or loudness match; trim and loop restart at the same
  position.
- **Cover art cards** — sounds with cover art show a blurred, enlarged cover behind a
  dark fade, with the small cover, title, artist and duration. Cards without cover art
  keep the standard style.
- **Library tools** — search, bulk favorite/move, and portable `.sbpack` exports that keep
  their collections and tags.
- **Tags and filters** — give sounds up to eight tags of 24 characters each from a pad's
  menu or the selection bar, and rename or remove them for the whole library. The filter
  menu in the search bar shows Favorites, hotkey and looping filters plus your tags, with
  a live count. A created tag stays in the library list with zero uses until you press
  **Remove**, and tags travel with packs, profiles and backups.
- **Profiles and backups** — save sounds, settings and hotkeys to a `.sbprofile`, or restore
  a profile or a backup after a conflict check. Sidetone also keeps an automatic full backup
  of your library, covers, settings and Deck pages in a `Sidetone Backups` folder in your
  Documents: at most one a day, only when something changed, with the newest three kept.
  **Settings → Backups** lists them, next to the safety copies made before a restore.
- **Extensions** — open **Extensions** in the sidebar to install first-party add-ons.
  The first one is **Webhook**, which sends an HTTP request when a sound plays. Each
  extension has its own settings, per-sound choices, encrypted secrets, a Test button and
  a log. An installed extension with a panel gets its own item under **Deck** in the
  sidebar and opens that panel as a full page; the sidebar scrolls when there are many
  extension items. Cards and Details show `by: <github-username>` from the extension's
  repository owner, and Details has an **Open** button instead of a second panel frame.
  An update keeps your settings, choices and secrets. The public list has first-party
  extensions only for now; third-party extensions come later.
- **Desktop behavior** — close to tray, Start with Windows (start at login on Linux), and
  in-app updates from 1.0.1 onward. The installer and the AppImage update themselves; a
  distro package names the command for its package manager.
- **What's new** — the **📖 What's new** button under **Settings → About** opens the
  release notes for the current version and older versions. After an update, Sidetone
  opens the notes for the new version once.

## Install

1. Open [the releases page](https://github.com/Dolfijn004/Sidetone/releases) and run the
   newest `Sidetone-Setup-<version>.exe`.
2. Windows will probably show **“Windows protected your PC”**. Click **More info**, then
   **Run anyway**. That warning appears because the installer is not code-signed; it does
   not mean anything is wrong with it.
3. Choose an install folder (the default is fine). No administrator rights are needed.
4. Start **Sidetone** from the Start menu or the desktop shortcut.
5. To send sounds to Discord or a game, open **Audio routing**. Windows offers
   **Install VB-CABLE** there; Linux offers **Create audio sink**. Both are explained below.

Some antivirus tools may also ask once because the app is unsigned. Allow it. The same SmartScreen warning appears again when you install a newer version, since every build is unsigned.

## Linux

Linux comes as a package for your distro, or as one self-contained AppImage. Take a file
from the [releases page](https://github.com/Dolfijn004/Sidetone/releases):

```bash
sudo apt install ./Sidetone-<version>.deb                  # Debian 12, Ubuntu 24.04+
sudo dnf install ./Sidetone-<version>.rpm                  # Fedora
sudo zypper install ./Sidetone-<version>.rpm               # openSUSE
sudo pacman -U ./sidetone-<version>-1-x86_64.pkg.tar.zst   # Arch Linux
```

The packages bring the tray library, `ffmpeg`, `espeak-ng` and the `libusb` runtime with
them, add a menu entry and put the app in `/opt/sidetone`. Updates arrive through the same
package manager; the settings panel names the command. Prefer one file? Use the AppImage:

```bash
chmod +x Sidetone-<version>.AppImage
./Sidetone-<version>.AppImage
```

FUSE is only needed for the AppImage: `libfuse2t64` and `fuse` on Ubuntu 24.04, `fuse` on
Debian 12, `fuse2` on Arch. Without FUSE, start it with
`APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-<version>.AppImage`. The AppImage updates itself.
To build the packages or run the app from source (Node.js 20 or newer):

```bash
sudo apt install ffmpeg espeak-ng libayatana-appindicator3-1   # Debian/Ubuntu
sudo pacman -S ffmpeg espeak-ng libayatana-appindicator        # Arch
npm install
npm start          # run from source
npm run dist:linux # build the AppImage, the deb and the rpm
npm run package:arch # build the Arch package (needs Arch and base-devel)
```

Sounds play on the standard output. For Discord you need a virtual sink, the Linux version
of VB-CABLE. The app creates one called `Soundboard` at start when it is missing. If it is
not there, press **Create audio sink** in **Audio routing**. The command below is the
manual version:

```bash
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard
```

Then set Discord's input to `Monitor of Soundboard`. `docs/linux.md` lists every package
per distro, the PipeWire way to keep the sink, and the features that differ from Windows.

## Decks

Sidetone drives four deck families from the **Deck** page. A family owns the wire
format; a model only adds its USB ids and its geometry, so one family covers many decks.

| Family | Models | USB ids | Picture | Keys |
| --- | --- | --- | --- | --- |
| Ajazz / Mirabox Stream Dock | AKP03E, AKP03, AKP03R, AKP153E/R rev. 2, Mirabox 293, 293 V2.5/V3/S V3, K1 Pro, Fifine D6 rev. 2, upHere 293 V3 | `0300`, `5500`, `6603`, `5548`, `3142`, `1200` | JPEG | 6 to 15 screens, 0 to 3 side keys, 0 to 3 encoders |
| Elgato expanded | MK.2 and its 15-key boards, XL, +, + XL, Neo, Pedal | `0fd9:0080`, `006d`, `00a5`, `00b9`, `006c`, `008f`, `00ba`, `0084`, `00c6`, `009a`, `0086` | JPEG | 3 to 36 |
| Elgato Mini | Mini, Mini 2022, Mini Discord, 6-key module | `0fd9:0063`, `0090`, `00b3`, `00b8` | BMP | 6 |
| Elgato 2017 | the first 15-key Stream Deck | `0fd9:0060` | BMP | 15 |

The exact table is `electron/deck-families.ts`: every model names its source, and only
the AKP03E is marked as tried on hardware. A deck Sidetone knows but does not drive yet
(the Ajazz AKP05 family, the first Mirabox boards, the Ulanzi D200, the Elgato Studio) is
named on the page with the reason, never dropped as "no deck found".

Close the vendor app before you switch the deck on: the Stream Dock app, or the Elgato
Stream Deck app (also from its tray icon). Only one program can hold the deck.

On Linux, install the udev rule once so your user may open the deck:

```bash
sudo cp build/70-sidetone-deck.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Then unplug the deck and plug it back in. If the deck is not recognised, the Deck page
names the USB ids it saw. Press **Copy deck report** there and send that text back: it
holds the HID devices, the model Sidetone chose, the first reports in hex, the app
version and the OS.

### Pages, navigation and folders

The screen keys sit on pages, and every page keeps its own name and its own keys in
`deck.json`. Pages and folders therefore survive a restart, and they travel with a
profile.

The drawing of the deck is the editor. Click a key, right-click it, or press Enter on it,
and its palette opens under the key. It lists every action a key can have, in this order:

- **On this key**: what the key does now.
- **Navigation**: **Page back**, **Back** and **Page on**.
- **Folders**: one line per folder.
- **Sounds**: one line per sound in the library.
- **Clear key**: the key does nothing again.

The line of the action the key has now is marked. One pick is saved at once, and the key
changes with it: a sound key shows the sound in its own colour, a folder key turns amber,
and a navigation key turns violet, so you can see at a glance what each key does. A right
click opens the same palette as a click. Escape or a click outside closes it, the arrow
keys and Enter work too, and a tap on a touch screen opens it as well. The last pick can
be undone from the line under the deck.

The palette always shows a find field. Type part of a name and only the matching lines
stay, in the same order; the arrow keys and Enter work on what is left. Escape clears the
text first, and a second Escape closes the palette. This matters as soon as a library has
more sounds than fit on one screen. A key of the navigation bar opens the palette too, but
it only says which job the bar gave it: the bar owns that place.

The automatic navigation bar sits in the same place on every page:

- **Page back** and **Page on** turn to the page before or after, and round at the ends.
- **Back** closes an open folder, then goes to the first page. On the first page it
  stops every sound.

A deck with side keys puts the bar on them, so no screen key is spent. A deck with only
screen keys puts the bar at the end of the last row: three keys from twelve screen keys
up, two from six, and one from three. Below three screen keys there is no automatic bar,
and those keys stay free for sounds.

The line above the board says which page the deck shows, and `Main / Taunts` when a
folder is open, so Back has a visible destination. When the connected deck has fewer keys
than the page uses, that line says how many keys cannot be reached from this deck.

You can also place a navigation action by hand, on any screen key, for example **Page on**
on the bottom-right key of an Elgato deck: click that key and pick it under **Navigation**.
A job you place by hand takes that place out of the automatic bar, so it never sits on two
keys, and the key the bar gives up can hold a sound again. On a deck of three to five
screen keys only **Page on** is automatic; you can place **Page back** and **Back** by hand.

A key that holds a sound with cover art shows the cover full bleed with the sound name on
a dark strip. A key without art keeps the sound's emoji and colour.

A key can hold a folder. Press it to open the folder: its sounds take the place of the
page, and **Back** closes it again. A folder holds sounds, one level deep. To fill a
folder, open it on the Deck page and pick a sound for each key, the same way as a page.
**✕** on a folder card removes the folder only: its sounds stay in the library, and you
can place them again. Inside a folder the bar is whole again, so **Back** can close it.

An empty key does nothing and is drawn as empty; you can give it an action later. The
**Navigation** buttons and the **Open** button beside a folder do exactly what a finger on
the deck does. Everything on this page is kept in `deck.json` (version 6) beside the
pages and folders, and travels with a profile.

### The Lumen look

The Deck page is a dark stage with backlit tiles. One page at a time fills the stage: the
big title, the page tabs and the two arrows above it, the board itself, and one line under
the board for the connection, the path, the reach and the deck switch. The Navigation and
Folders trays sit under the stage, so the keys stay the biggest thing on the page.

Every deck shape keeps the same parts on the same places:

- **6 keys** (3 x 2): two bar keys, and no **Back**.
- **15 keys** (5 x 3): three bar keys at the end of the last row.
- **32 keys** (8 x 4) and the **Plus**: the bar at the end of the last row, and the Plus
  draws its dials and touch strip too. Sidetone still does not drive those dials.
- **Ajazz**: three key rows, then the three side keys as one plain row under them with
  their job beside them, then the three dials.

A page turn slides the board 16 px and fades it over about 190 ms. Nothing else on the
page moves, a press never waits for it, and with the system set to less motion the slide
becomes a plain fade.

The colours and the fonts are the app's own, lifted into named tokens at the top of
`styles.css` (`--deck-stage`, `--deck-tile`, `--deck-nav`, `--deck-folder` and so on), so
the Deck section cannot drift from the rest of the window. The canvas that draws a real
deck's keys is unchanged: what the window shows, the hardware shows too.

![The Deck page on an Ajazz AKP03E, with the bar on the side keys](docs/deck/deck-lumen-ajazz.jpg)

![The key palette open with a search typed, on an Elgato MK.2](docs/deck/deck-lumen-menu.jpg)

![Fifteen keys on an Elgato MK.2, the bar at the end of the last row](docs/deck/deck-lumen-15.jpg)

![Six keys on an Elgato Mini, two bar keys and no Back](docs/deck/deck-lumen-6.jpg)

#### Undo

Deleting a page, deleting a folder, clearing a key, renaming a page and bringing the
Stream Dock board over can all be undone. Sidetone keeps the last ten of those, newest
first.

There are two ways to reach it. After one of those actions a line appears at the bottom
of the window, for example `Page 'Taunts' deleted`, with an **Undo** button. The line
goes away by itself after about eight seconds. **Ctrl+Z** undoes the last one at any
time, and **Ctrl+Shift+Z** puts it back. Escape closes the line and undoes nothing.

The line sits at the bottom of the window and the page makes room for it, so it never
covers a key.

The list lives in memory beside `deck.json` and is not written into it. It therefore
does not survive a restart. The file is never left half written: an undo writes the
whole earlier board in one go, the same way any other save does.

A normal pick of a sound or a folder is not an undo step. Only the five actions above
are. `deck.json` keeps its version and the profile format does not change.

![The line after deleting a page, with Undo](docs/deck/deck-lumen-undo.jpg)

### Add a deck model

When a new deck speaks a protocol Sidetone already knows, adding it is one entry in
`DECK_MODELS` in `electron/deck-families.ts`:

```ts
{
  id: 'brand-model',            // unique, lower case
  name: 'Brand Model',          // shown on the Deck page
  vendorId: 0x1234,             // from `lsusb`, Device Manager or the deck report
  productId: 0x5678,
  family: 'streamdock',         // which wire format it speaks
  keys: 15, displays: 15, side: 0, encoders: 0,
  cols: 5, rows: 3,
  image: { width: 112, rotation: 180 },
  control: { usagePage: 0xffa0, usage: 1 },
  tested: false,
  source: 'where the ids and the picture size come from',
}
```

Nothing else changes: the family supplies the report layout, the packet size, the
brightness and reset commands, the firmware and serial reads, and the input report. Set
`packetSize` on the model only when it differs from its family (the first Mirabox 293
writes 512-byte packets). A model with `displays: 0` has keys but no screen, like the
Pedal.

A deck with a new protocol needs a family in `DECK_FAMILIES` and its encode/decode code
in `electron/deck-protocol.ts`. Add the ids to `build/70-sidetone-deck.rules` too, and a
fixture to `tests/deck-protocol.test.mjs` so the layout is checked without hardware.

## Send sounds to Discord, a game or voice chat

Out of the box sounds play on your normal speakers. To send them to other people you need
a virtual audio cable:

1. Press **Install VB-CABLE** in **Audio routing**. Sidetone downloads VB-Audio's own
   package, checks it, and runs VB-Audio's setup. Windows asks for permission once.
   Restart when it says so. You can also install it yourself from
   <https://vb-cable.com/>.
2. Set **Sidetone output** to `CABLE Input (VB-Audio Virtual Cable)`. The **Use cable**
   button picks it for you.
3. Leave **Local output** on your headphones or speakers so you still hear the sounds.
4. In Discord (or the game), set the **input / microphone device** to
   `CABLE Output (VB-Audio Virtual Cable)`.

Your normal microphone is a separate device. To talk and play sounds through the same
cable, select your mic under **Microphone** in Sidetone and tick
**Pass my mic through to the Sidetone output**. Discord then only needs the cable as its
input.

If Discord's noise suppression (Krisp) cuts sounds off, turn it off in
Discord → Voice & Video.

VB-CABLE is made by VB-Audio: <https://vb-cable.com/>. It is donationware; donations are welcome.

## Quick start

- **Add sounds** — click `＋ Add sounds`, or drag audio files onto the window. They are
  copied into the app's own folder, so moving the originals afterwards is fine.
- **Play** — click a pad. Right-click or use the editor for volume, hotkey, trim, loop,
  fade and routing per sound.
- **Filter and tag** — use the filter button in the search bar to show Favorites, sounds
  with or without a hotkey, looping sounds or one of your tags. Right-click a pad and
  choose **Edit tags…**, or select sounds and press **Tags**, to add, rename or remove
  tags. Unchecking a tag takes it off those sounds but keeps it in your library list
  until you press **Remove**.
- **Collections** — use the `＋` beside the collection tabs to add one, then right-click a
  pad and choose **Add to collection** to file it.
- **Hotkeys** — click a sound's hotkey field and press a combination. Hotkeys work while
  another app is focused.
- **Stop everything** — the `■ Stop all` button, or `Esc` while the window is focused.
- **Close to tray** — by default the window hides to the tray instead of quitting;
  right-click the tray icon to quit.
- **Share a pack** — `📦 Export` under **Settings → Library & data** writes a `.sbpack` you
  can send to a friend; they use `⬇️ Import` there, or **Import library** from
  **Add sounds**. Packs contain sounds, collections and tags, never settings or hotkeys.
- **Extensions** — open **Extensions** in the sidebar to install and set up Webhook, turn
  it on and press **Test**. If an installed extension has a panel, its own item appears
  under **Deck**; choose it to open the panel as a full page. `EXTENSIONS.md` describes
  the extension contract, and `npm run start:extensions` starts a local test mode without
  network access.

## Recording

`● Record` can capture your microphone, the cable, or system audio. **System audio** records
everything the computer plays, but Windows requires clicking **Start recording** in the
**Record** panel first, even when recording is started from a hotkey. Left/right channel
selection works for stereo sources.

## Your data

Everything lives in `%APPDATA%\Sidetone` on Windows and `~/.config/Sidetone` on Linux. The
automatic backups are the exception: they sit in a `Sidetone Backups` folder in your
Documents, apart from the live files. An update from an older version moves the old
`%APPDATA%\Soundboard` folder here once, and then removes it. The folder holds
`library.json` plus the `sounds` folder, and a backup of the library is written
automatically. **Back up profile** saves sounds, settings and hotkeys to one `.sbprofile`
file — keep that file private. Uninstalling keeps your library, so reinstalling later picks
it up again.

## If something doesn't work

- **No sound in Discord** — Sidetone output must be the cable *input* and Discord's input
  must be the cable *output*; they are different devices with similar names.
- **A hotkey does nothing** — another app already owns that combination. Pick a different
  one; Sidetone warns when it cannot register a hotkey.
- **Link import fails** — the first MP3/WAV import downloads yt-dlp and ffmpeg (about
  105 MB) and needs internet access; antivirus or a locked-down network can block it.
  **Update yt-dlp** in the link panel refreshes the downloader.
- **The AppImage stops with a sandbox error** — start it with
  `./Sidetone-<version>.AppImage --no-sandbox`. A distro package does not need this flag.

## Build from source

You need Node.js 20 or newer and Git.

1. `npm install` — install the build tools.
2. `npm start` — build and open the app.
3. `npm test` — build and run the unit tests.
4. `npm run dist` — write `Sidetone-Setup-<version>-local.exe` to `release/`. This step is
   Windows-only; `docs/linux.md` shows the Linux packages and the AppImage.

`npm run dist` makes a local installer. It needs no tag and no clean tree. It runs
`npm run license:check` first, so the license and notice text must be in place. The file
name ends in `-local`, so it cannot be mistaken for a release.

To make a build for other people, run `npm run dist:release`. That command needs a clean
tree, a `v<version>` tag on the commit, and release notes with the source link. It writes
`Sidetone-Setup-<version>.exe`, the name the updater expects. See `RELEASING.md` for the
full steps.

## License

Sidetone is free software: you can use, change and share it under the **GNU General
Public License, version 3** (`GPL-3.0-only`). If you share a changed version, you must
share its source under the same license. The program comes with no warranty.

Copyright (C) 2026 Dolfijn (GitHub: Dolfijn004).

Source: https://github.com/Dolfijn004/Sidetone

The Sidetone name and icon are not part of the license. Only the releases on
[the release page](https://github.com/Dolfijn004/Sidetone/releases) are official.
