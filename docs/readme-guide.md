# How to write the README

This guide is for the maintainer's AI agent. It says how to turn this repository
into a README that helps someone who sees Sidetone for the first time. It is not
the README. Do not rewrite `README.md` from this file without the maintainer's
word.

`README.md` today has a table of contents and this order: Highlights, Screenshots,
Features, Installation, Extensions, Decks, Themes, Send sounds to Discord, Quick start,
Recording, Profiles/backups and tags, Updates and What's new, Your data, If something
doesn't work, Build from source, License. The section list and the checklist below are
the target for a rewrite, not a description of the current file.

Read `README.md`, `docs/linux.md`, `docs/linux-test-results.md`, `RELEASING.md`
and `package.json` before you write. Everything you put in the README must come
from those files or from a command you ran.

## The order of the sections, and why

A new reader asks the same questions in the same order. Follow that order.

1. **What the app is** — one paragraph. Name the problem it solves: sounds to a
   virtual sink so Discord and games hear them, per-pad routing, mic
   passthrough, hotkeys. No feature list yet.
2. **What you need** — Windows or Linux, the sound setup, and the one thing that
   surprises people: a virtual audio cable.
3. **Install per operating system** — Windows first, then Linux with one block
   per form. A reader stops here if their system is not covered.
4. **First start** — what the window shows, where the library lives, how to pick
   the output. This is where a new user gets stuck.
5. **Connect a deck** — the Stream Dock page, and what to do when no deck is
   found.
6. **Add sounds** — the folder, drag and drop, the link importer, text to
   speech.
7. **Troubleshooting** — the five failures people actually hit: no sound in
   Discord, no tray icon, hotkeys do nothing, FUSE missing, no deck.
8. **Build from source** — for the few who want it. Keep it short and link to
   the docs.
9. **License and credits** — GPL-3.0-only, Dolfijn as the maker, and the
   libraries the app uses.

Why this order: install before features, because a reader who cannot install
never reads the features. Troubleshooting after the happy path, because it only
makes sense once the reader knows what normal looks like. Build steps last,
because they are for a different reader.

## Linux gets the same weight as Windows

Do not write "Linux is also supported" and move on. Give each form its own block
with the real commands, in this order: `.deb`, `.rpm`, pacman, AppImage.

```bash
# Debian 12 and Ubuntu 24.04 and newer
sudo apt install ./Sidetone-<version>.deb

# Fedora and openSUSE
sudo dnf install ./Sidetone-<version>.rpm

# Arch Linux
sudo pacman -U ./sidetone-<version>-1-x86_64.pkg.tar.zst

# AppImage: one file, no install
chmod +x Sidetone-<version>.AppImage
./Sidetone-<version>.AppImage
```

Say what the package manager brings with it: the appindicator library for the
tray, `ffmpeg` for the link importer and `espeak-ng` for text to speech. Say
that the deck page needs `libusb-1.0-0`. Say that a package install starts with
`sidetone`, and that the AppImage starts from its own path.

Say that FUSE is only needed for the AppImage, and name the package per distro:
`libfuse2t64` and `fuse` on Ubuntu 24.04, `fuse` on Debian 12, `fuse2` on Arch.
Give the fallback `APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-<version>.AppImage`.

Then link to `docs/linux.md` for the details: the virtual sink, PipeWire, the
Wayland note, the per-distro package lists. Do not copy that file into the
README. One line per topic and a link is enough.

## The table of contents

Put the table of contents right under the first paragraph. Every heading in the
README appears in it, and every link points at a heading that exists. GitHub
makes the anchor from the heading text: lowercase, spaces become hyphens, and
punctuation is dropped.

```markdown
- [What Sidetone is](#what-sidetone-is)
- [What you need](#what-you-need)
- [Install on Windows](#install-on-windows)
- [Install on Linux](#install-on-linux)
- [First start](#first-start)
- [Connect a deck](#connect-a-deck)
- [Add sounds](#add-sounds)
- [Troubleshooting](#troubleshooting)
- [Build from source](#build-from-source)
- [License and credits](#license-and-credits)
```

Check the anchors before you submit: open the file on GitHub, click each link,
and confirm it lands on the heading. A heading with a code word in it, like
`## The .deb package`, gets an anchor without the dot: `#the-deb-package`.

## Writing rules

- Short sentences. One idea per sentence.
- Speak to the reader as "you". Not "the user".
- No sales talk. "Powerful", "seamless" and "next level" say nothing.
- No feature that is not in the code. If you cannot find it in `src/` or
  `electron/`, leave it out.
- Every command must exist in this repository. `npm run dist:linux` exists;
  `npm run build:linux` does not.
- Check the version before you write it. Read it from `package.json`.
  Write `<version>` in commands, not a number that goes stale.
- Check every path you name: `docs/linux.md`, `docs/linux-test-results.md`,
  `release-notes/v<version>.md`, `~/.config/Sidetone`.
- Say what a step gives the reader, not how hard it was to build.

## What to avoid

- A wall of text with no headings. If a section passes 200 words, split it.
- Screenshots with no caption. If a picture needs a paragraph to explain it, the
  picture is wrong.
- Badges that say nothing: build status for a repo with no CI on that branch, a
  download count, a "made with love" badge.
- A table of contents that does not match the headings.
- "Coming soon", "planned", "in a future version". Write what is there.
- Copying `docs/linux.md` into the README. Link to it.
- Install steps that skip the virtual cable. Without it, Discord hears nothing
  and the reader thinks the app is broken.

## Checklist before you submit

1. The first paragraph says what the app does, in one paragraph, with no
   feature list.
2. The table of contents lists every heading, and every link opens its heading.
3. Windows and Linux both have install steps with real commands.
4. Each Linux form has its own block: `.deb`, `.rpm`, pacman, AppImage.
5. The runtime packages are named per distro, and FUSE is marked as AppImage
   only.
6. Every command in the file exists in `package.json` or in the repository.
7. Every path and version you name is checked against the repository.
8. Troubleshooting covers no sound in Discord, no tray icon, dead hotkeys,
   missing FUSE and no deck.
9. No badge, no screenshot and no promise that does not help the reader.
10. The license (GPL-3.0-only) and Dolfijn as the maker are in the last section.
