# Sidetone

Sidetone is the new name of Soundboard, from version 1.0.4. Your sounds, settings and
hotkeys stay where they are; only the name, the window and the installer file change.

A soundboard for playing clips into Discord, games or voice chat, with global hotkeys,
per-sound routing and microphone passthrough.

**Windows 10 or 11, 64-bit**, and **Linux** (Debian/Ubuntu, Arch and derivatives) from
source or as an AppImage. Sidetone is free software under the GNU General Public License,
version 3. The Windows installer is not signed with a commercial certificate.

## Features

- **Play anywhere** — send clips to Discord, a game or voice chat through a virtual audio
  cable, to your headphones, or to both at once, with per-sound output routing.
- **Link download** — paste a YouTube or other supported link, preview the track, and save
  it as MP3, WAV or the best original audio (M4A when offered) straight into the library.
  The download tools are fetched once, and yt-dlp can be updated from the same panel.
- **Spotify import** — paste an `open.spotify.com` track, album or playlist link in the same
  panel. Sidetone reads the title, artist, album and cover from Spotify, then finds each
  track with yt-dlp so you can pick the right result and import it. Spotify does not allow
  downloading its own audio, so the sound comes from the matching public track. No Spotify
  account is needed.
- **Global hotkeys** — trigger pads and stop everything while another app is focused.
- **Stream Dock** — a **Deck** page for the Ajazz Stream Dock AKP03E (tested on Windows):
  six screen keys, three side keys and three encoder presses, each with one sound. Hold a
  key to repeat it, and press again to stop. The deck stays off until you turn it on.
- **Mic passthrough** — mix your microphone into the same cable, so others hear you and the
  sounds through one input.
- **Recording** — capture a microphone, the cable or Windows system audio, including one
  stereo channel, and save straight to a pad.
- **Sound editor** — volume, hotkey, trim, loop, fade, per-pad overlap/restart/exclusive
  playback and routing, plus favorites and collections.
- **Library tools** — search, bulk favorite/move, and portable `.sbpack` exports that keep
  their collections.
- **Profiles and backups** — save sounds, settings and hotkeys to a `.sbprofile`, or restore
  a profile or an automatic pre-restore backup after a conflict check.
- **Desktop behavior** — close to tray, Start with Windows (start at login on Linux), and
  in-app updates from 1.0.1 onward. Updates are Windows-only.

## Install

1. Open [the releases page](https://github.com/Dolfijn004/Sidetone/releases) and run the
   newest `Sidetone-Setup-<version>.exe`.
2. Windows will probably show **“Windows protected your PC”**. Click **More info**, then
   **Run anyway**. That warning appears because the installer is not code-signed; it does
   not mean anything is wrong with it.
3. Choose an install folder (the default is fine). No administrator rights are needed.
4. Start **Sidetone** from the Start menu or the desktop shortcut.

Some antivirus tools may also ask once because the app is unsigned. Allow it. The same SmartScreen warning appears again when you install a newer version, since every build is unsigned.

## Linux

Linux gets a self-contained AppImage. Get `Sidetone-<version>.AppImage` from the
[releases page](https://github.com/Dolfijn004/Sidetone/releases), then:

```bash
chmod +x Sidetone-<version>.AppImage
./Sidetone-<version>.AppImage
```

Ubuntu 24.04 needs `libfuse2t64` and `fuse` for that; without FUSE use
`APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-<version>.AppImage`. To build the AppImage,
or run the app from source (Node.js 20 or newer):

```bash
sudo apt install ffmpeg espeak-ng libayatana-appindicator3-1   # Debian/Ubuntu
sudo pacman -S ffmpeg espeak-ng libayatana-appindicator        # Arch
npm install
npm start          # run from source
npm run dist:linux # build release/Sidetone-<version>.AppImage
```

Sounds play on the standard output. For Discord you need a virtual sink, the Linux version
of VB-Cable. The app creates one called `Soundboard` at start when it is missing; the
command below is the manual version:

```bash
pactl load-module module-null-sink sink_name=Soundboard \
  sink_properties=device.description=Soundboard
```

Then set Discord's input to `Monitor of Soundboard`. `docs/linux.md` lists every package
per distro, the PipeWire way to keep the sink, and the features that differ from Windows.

## Decks

Sidetone drives two deck families from the **Deck** page:

- **Ajazz Stream Dock AKP03E** (USB `0300:3002`): six screen keys, three side keys and
  three encoder presses.
- **Elgato Stream Deck MK.2** (USB `0fd9:0080`, and the 2019 board `0fd9:006d`): fifteen
  keys in three rows of five, each with its own sound.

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

## Send sounds to Discord, a game or voice chat

Out of the box sounds play on your normal speakers. To send them to other people you need
a virtual audio cable:

1. Install **VB-CABLE** (free) from <https://vb-audio.com/Cable/> and reboot if it asks.
2. Open Sidetone → **Audio routing**.
3. Set **Sidetone output** to `CABLE Input (VB-Audio Virtual Cable)`. The **Use cable**
   button picks it for you.
4. Leave **Local output** on your headphones or speakers so you still hear the sounds.
5. In Discord (or the game), set the **input / microphone device** to
   `CABLE Output (VB-Audio Virtual Cable)`.

Your normal microphone is a separate device. To talk and play sounds through the same
cable, select your mic under **Microphone** in Sidetone and tick
**Pass my mic through to the Sidetone output**. Discord then only needs the cable as its
input.

If Discord's noise suppression (Krisp) cuts sounds off, turn it off in
Discord → Voice & Video.

## Quick start

- **Add sounds** — click `＋ Add sounds`, or drag audio files onto the window. They are
  copied into the app's own folder, so moving the originals afterwards is fine.
- **Play** — click a pad. Right-click or use the editor for volume, hotkey, trim, loop,
  fade and routing per sound.
- **Collections** — use the `＋` beside the collection tabs to add one, then right-click a
  pad and choose **Add to collection** to file it.
- **Hotkeys** — click a sound's hotkey field and press a combination. Hotkeys work while
  another app is focused.
- **Stop everything** — the `■ Stop all` button, or `Esc` while the window is focused.
- **Close to tray** — by default the window hides to the tray instead of quitting;
  right-click the tray icon to quit.
- **Share a pack** — `📦 Export` under **Settings → Library & data** writes a `.sbpack` you
  can send to a friend; they use `⬇️ Import` there, or **Import library** from
  **Add sounds**. Packs contain sounds and collections, never settings or hotkeys.

## Recording

`● Record` can capture your microphone, the cable, or system audio. **System audio** records
everything the computer plays, but Windows requires clicking **Start recording** in the
**Record** panel first, even when recording is started from a hotkey. Left/right channel
selection works for stereo sources.

## Your data

Everything lives in `%APPDATA%\Sidetone` on Windows and `~/.config/Sidetone` on Linux. An
update from an older version moves the old `%APPDATA%\Soundboard` folder here once, and
then removes it. The folder holds `library.json` plus the `sounds` folder, and a backup of
the library is written automatically. **Back up profile** saves sounds, settings
and hotkeys to one `.sbprofile` file — keep that file private. Uninstalling keeps your
library, so reinstalling later picks it up again.

## If something doesn't work

- **No sound in Discord** — Sidetone output must be the cable *input* and Discord's input
  must be the cable *output*; they are different devices with similar names.
- **A hotkey does nothing** — another app already owns that combination. Pick a different
  one; Sidetone warns when it cannot register a hotkey.
- **Link import fails** — the first MP3/WAV import downloads yt-dlp and ffmpeg (about
  105 MB) and needs internet access; antivirus or a locked-down network can block it.
  **Update yt-dlp** in the link panel refreshes the downloader.

## Build from source

You need Node.js 20 or newer and Git.

1. `npm install` — install the build tools.
2. `npm start` — build and open the app.
3. `npm test` — build and run the unit tests.
4. `npm run dist` — write `Sidetone-Setup-<version>-local.exe` to `release/`. This step is
   Windows-only; `docs/linux.md` shows the Linux build and the AppImage.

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
