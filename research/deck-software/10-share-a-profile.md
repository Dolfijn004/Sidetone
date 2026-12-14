# Sharing a profile

A profile is the unit a Stream Deck user shares: one layout for one device, sent as a
single file. Elgato's own documentation is unusually clear about what the file does not
contain, and those gaps are the interesting part for Sidetone.

## What the Elgato app does

**Export.** Open Preferences, go to the Profiles tab, right-click the profile and choose
Export. The app writes one `.streamDeckProfile` file. A maker who sells a profile bundles
that file with icons and guides in a ZIP before uploading it, because the profile file
alone does not carry those extra files. Since Stream Deck 7.1 an exported profile also
carries files that an action has embedded as a plugin resource (music, scripts,
configuration), but only files the plugin embedded through the SDK, and only on 7.1 or
later.

**Import.** Double-click the `.streamDeckProfile` file and confirm, or drag the file into
the app. A whole-set backup (Settings, Profiles, right-click, Backup All) writes one
`.StreamDeckProfilesBackup` file instead; importing it **overwrites the existing
profiles** of that machine, which is a real risk when the recipient only wanted to add
one board.

**What travels.** The key layout, the icons the maker set, and every action's settings.

**What does not travel, and what the user sees.**

- **Plugins.** An exported profile contains the actions, never the plugins behind them.
  Keys that point at a plugin the recipient does not have show a **question mark** on the
  key instead of the action's icon. Stream Deck 6.9 made this self-contained: on import
  the app lists the missing plugins and offers to install them in one step (6.9 for
  backups, 7.0 for profiles, 7.1 also for the files an action uses). Before that, the user
  searched the Marketplace by hand, but the missing plugin's name was shown, which was
  enough to find it.
- **Linked files.** Elgato's Action Sharing page says it plainly: linked files such as
  MP3s or images are not included and must be relinked. A maker-doc page repeats it for
  soundboards: the audio file's path is specific to the computer that made the profile,
  and the files are not part of the profile.
- **Icon packs.** A downloaded icon pack is not carried over either; the icons that were
  applied to keys come along, the pack itself does not.
- **Device size.** Profiles are made for one model. A profile from a larger deck on a
  smaller one gets gaps and layout problems, which is why makers ship one profile per
  device and name the device in the title.
- **Freshness.** A shared profile never updates itself. When the maker changes it, the
  recipient downloads and imports it again.

**What a recipient is expected to do.** Install the missing plugins (one click since
6.9), relink the missing files (still manual), then check every key. Elgato does not offer
to remap a 32-key profile onto a 15-key deck.

## Sources

- Elgato, "How to Back Up and Restore Profiles": `.StreamDeckProfilesBackup`, import
  overwrites existing profiles, the "?" on keys of missing plugins, 6.9 installs them
  automatically.
  https://help.elgato.com/hc/en-us/articles/360048424432-Elgato-Stream-Deck-How-to-Back-Up-and-Restore-Profiles
- Elgato, "Action Sharing" (updated 5 November 2024): what can be shared, the "?" note,
  and "Linked files, like MP3s or images, won't be included and must be relinked".
  https://help.elgato.com/hc/en-us/articles/29655138607505-Elgato-Stream-Deck-Action-Sharing
- Elgato Makers, "What are profiles?": profile limitations, including plugins not
  transferred, audio paths specific to the computer, and hardware differences on a
  smaller deck.
  https://docs.elgato.com/makers/stream-deck/profiles/what-are-profiles
- Elgato, "Packaging" (Marketplace): export one `.streamDeckProfile`, then bundle it with
  icons and guides in a ZIP; name the device in the profile name.
  https://docs.elgato.com/stream-deck/profiles/packaging
- Elgato, "Embedded Resources" (SDK): resources an action embeds travel inside the
  `.streamDeckProfile`, from 7.1.
  https://docs.elgato.com/streamdeck/sdk/guides/resources
- Elgato, Stream Deck 7.1 release notes: profiles now include files configured in an
  action; profiles name the plugins they need on import.
  https://help.elgato.com/hc/en-us/articles/41533810232721-Elgato-Stream-Deck-7-1-Release-Notes
- Elgato, "Download and use Profiles": the ZIP a buyer gets, the `.streamDeckProfile`
  inside, and the extra plugin that has to be downloaded after import.
  https://help.elgato.com/hc/en-us/articles/33556495589905-Elgato-Stream-Deck-Download-and-use-Profiles
- aris-create, "Import a Stream Deck Profile" (2026): "It does not hold plugins", since
  7.1 it holds files an action uses, and a profile does not update itself.
  https://arise-create.de/en/knowledge/stream-deck-profile-import
- A user's migration note (2023): after importing, plugins were missing and the key
  showed "?", but the plugin name was visible, so re-downloading restored the keys in
  place; icon packs needed downloading again.
  https://note.com/numo00/n/nb968e0313f04?hl=en

## What Sidetone can copy

The pattern that matters is not the file extension. It is that a shared board arrives
**complete or with a named gap**, never silently half empty.

1. **Mark a missing sound instead of dropping it.** A Sidetone profile keeps key values as
   sound ids. On import, a key whose id is not in the library can keep the assignment and
   show a warning plate ("sound missing: Air horn") the way Elgato shows "?" on a key.
   The user then either adds the sound with that name or picks another one from the
   key menu. This is the single biggest failure a first-time user hits, and the cheapest
   to fix, because the id and the name are already in the file.
2. **Say what is missing, in one list, right after the import.** "This profile uses 4
   sounds you do not have: Air horn, Bruh, ... Add them with Add sounds, or pick another
   sound on those keys." Elgato learned this the hard way: its first answer was a "?" per
   key and no summary, and 6.9 replaced it with one prompt that installs everything.
3. **Warn about the deck size before the keys land.** A profile keeps the model it was
   made on. On import, if the other deck has fewer screen keys, say so and name the keys
   that will not fit. Elgato does not do this; makers dodge it by shipping one profile per
   device. Sidetone can do better with one line and a count.
4. **Ship the sounds with the board.** Sidetone already has two files: `.sbprofile` for
   settings, sounds and the deck, and `.sbpack` for sounds and collections only. A third
   choice, "Export board with its sounds", would fill the same gap Elgato closed in 7.1
   only for plugins that embed resources. Because Sidetone owns both formats and keeps
   files in its own library folder, it can carry exactly the sounds the keys point at and
   nothing else.
5. **Never overwrite on import.** Elgato's backup restore overwrites every profile of the
   machine. With several pages and folders, Sidetone should import as a new board (or ask
   first, with the old board kept in the undo), so a shared board cannot eat a user's work.

## Cost

Cheap: keeping a key whose sound is missing and marking it, plus an import summary that
lists the missing names and the keys that do not fit. That is one pass over the imported
pages in the deck layer, one new plate in the drawing, and one line in the page. Also
cheap: import as a new board instead of overwriting, because the deck state is already
one object in `deck.json`.

Expensive: a bundle that carries audio and icons in one file, plus relinking by name when
a file was renamed, plus remapping a large board onto a smaller deck. That needs a new
file format version, a zip reader, and a real migration path; it is worth doing only once
users actually swap boards.
