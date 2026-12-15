# Undo and safety

What Elgato Stream Deck, OpenDeck, Deckboard, Bitfocus Companion and the plugins
around them do about undo, history and recovery when a deck is edited by mistake.

## What the tools do

**Elgato Stream Deck: no undo, recovery by backup.**
A key is cleared with a right-click and Delete, or by selecting it and pressing the
Delete key; there is no confirmation step and no undo in the editor. A page is
deleted from the page list the same way, and the pages after it move down one
number, so their places change as well. A folder with a lot of work inside goes the
same route. Users do ask what to do after such a mistake, and the question itself
shows that no undo exists to reach for.
(https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages,
https://sleepfreaks-dtm.com/en/dtm-materials/stream-deck,
https://www.reddit.com/r/elgato/comments/1ffxh4m/undo_recover_deleted_folder_in_stream_deck_editor/)

Recovery is built around whole-profile backups instead:

- Settings, Profiles, Backup All, Create Backup… writes one portable
  `.StreamDeckProfilesBackup` file with every profile.
- Restoring replaces every profile on every device and cannot be undone, so the
  guides say: make a fresh backup before you restore.
- Automatic backups exist since 5.3 and are taken when the app updates. Version 6.6
  added "automatic backup and recovery in the event of data loss". The files sit in
  `%APPDATA%\Elgato\StreamDeck\BackupV3` on Windows.
- Add Default Profile gives back a clean copy of the layout the device shipped with.

(https://help.elgato.com/hc/en-us/articles/360048424432-Elgato-Stream-Deck-How-to-Back-Up-and-Restore-Profiles,
https://help.elgato.com/hc/en-us/articles/26005306818701-Elgato-Stream-Deck-6-6-Release-Notes,
https://getflowkits.com/blog/how-to-back-up-stream-deck-profiles/,
https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-restore-stream-decks-default-profile)

The cost of that model shows up in a user report: one backup covers every device, so
restoring to fix one deck also throws away later work on the others. People work
around it with their own folder copies, which is only safe while the app is closed.
(https://forum.keyboardmaestro.com/t/could-km-overcome-an-issue-design-flaw-of-the-stream-deck-app-backups/36026)

**OpenDeck.** An action is removed with right-click, Delete, and a profile is a
single JSON file. Since 2.12.0 the settings view has backup and restore of the whole
config directory; before that the advice was to copy the folder.
(https://github.com/nekename/OpenDeck,
https://github.com/nekename/OpenDeck/wiki/0.-FAQ,
https://github.com/nekename/OpenDeck/releases)

**Deckboard.** Profiles are files with a load, save and reset route on its server.
Reset puts a profile back to its default state; there is no undo of a single edit.
(https://deepwiki.com/dejr1995/deckboard/5-configuration-system)

**Bitfocus Companion.** No per-edit undo either, but its safety work is the most
developed of the four: export to `.companionconfig` in three formats (compressed,
JSON, YAML), export of a single page, import of chosen categories with the rest kept,
notes written into the export file, and scheduled backups to several directories with
a "number of backups to keep" limit. Its own import page tells the user to export
first "in case you make a mistake".
(https://companion.free/user-guide/v5.1/config/import-export,
https://companion.free/user-guide/v5.1/config/settings,
https://bitfocus.io/docs/buttons/administration/configuration-import-export)

**Where the alternatives beat Elgato.** The Move More plugin (a Stream Deck plugin
that edits profiles directly) backs up the whole profile before every Apply and lists
those backups, so every change can be undone. The `opendeck-mcp` tool keeps the last
30 backups of the files it touches and has `restore_backup` and `undo_live` for an
edit it just made.
(https://github.com/viksra/streamdeck-movemore,
https://github.com/kastro5/opendeck-mcp)

## Sources

- Elgato, Pages (delete a page, page keys, page indicator):
  https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages
- Elgato, How to Back Up and Restore Profiles:
  https://help.elgato.com/hc/en-us/articles/360048424432-Elgato-Stream-Deck-How-to-Back-Up-and-Restore-Profiles
- Elgato, 6.6 release notes (automatic backup and recovery):
  https://help.elgato.com/hc/en-us/articles/26005306818701-Elgato-Stream-Deck-6-6-Release-Notes
- Elgato, restore the default profile:
  https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-restore-stream-decks-default-profile
- FlowKits, backup and restore, and where the automatic backups sit:
  https://getflowkits.com/blog/how-to-back-up-stream-deck-profiles/
- Sleepfreaks, remove a button assignment:
  https://sleepfreaks-dtm.com/en/dtm-materials/stream-deck
- Reddit r/elgato, "Undo / Recover deleted folder in Stream Deck editor?":
  https://www.reddit.com/r/elgato/comments/1ffxh4m/undo_recover_deleted_folder_in_stream_deck_editor/
- Keyboard Maestro forum, one backup for all devices, and restoring over newer work:
  https://forum.keyboardmaestro.com/t/could-km-overcome-an-issue-design-flaw-of-the-stream-deck-app-backups/36026
- OpenDeck README (right-click Delete, edit appearance) and FAQ (profiles, backups):
  https://github.com/nekename/OpenDeck,
  https://github.com/nekename/OpenDeck/wiki/0.-FAQ
- OpenDeck releases, backup and restore of the config directory:
  https://github.com/nekename/OpenDeck/releases
- Deckboard configuration system, load, save and reset:
  https://deepwiki.com/dejr1995/deckboard/5-configuration-system
- Bitfocus Companion, import and export, and backups with a retention count:
  https://companion.free/user-guide/v5.1/config/import-export,
  https://companion.free/user-guide/v5.1/config/settings
- Bitfocus Buttons, export and import with notes:
  https://bitfocus.io/docs/buttons/administration/configuration-import-export
- Move More, a backup before every apply, with an undo list:
  https://github.com/viksra/streamdeck-movemore
- opendeck-mcp, 30 backups, `restore_backup`, `undo_live`:
  https://github.com/kastro5/opendeck-mcp

Two things to keep in mind. Elgato's help pages disagree with each other on whether
the Next/Previous Page keys can be deleted, which matters because a deleted page key
leaves no way back. And the Reddit thread above gives the user's side only; its
replies did not load for me, so I use it as proof that the situation happens, not as
proof of what Elgato answered.

## What Sidetone can copy

The benefit for a first-time user is that a wrong click never costs a whole evening.
Sidetone already saves at once and keeps one step back for a key, which is more than
Elgato offers there; two mistakes are still unprotected: removing a folder (with all
its sounds placed) and removing a page (with every key on it). Both are one press
away and neither asks first.

The smallest implementation, in the order I would do it:

1. **Let the undo cover a deleted folder and a deleted page.** Keep the removed
   object in memory next to the existing undo slot, and let the undo line read
   "Folder Taunts deleted · Undo". The sounds are never lost, so this is a state
   reversal, not a file copy.
2. **Say what will go before it goes, in the same line, not a dialog.** "Remove page
   Main with 12 keys?" with Remove and Cancel in place is enough for the two
   destructive buttons, and it costs no new screen.
3. **Name the last change in the undo line with the key or the folder**, so a user
   who comes back to the page sees what is still reversible.

What I would list and not build now: a real history that survives a restart, a
`Ctrl+Z` chain across pages, and automatic snapshots of `deck.json`. Companion shows
that scheduled backups with a retention count are the professional answer, but that
is a separate feature with its own file policy, and it is not needed for a first-time
user with twelve keys.

## Cost

Cheap: the first two points are one more field in the deck state and one line of
confirmation, with no new file format and no new screen, and they reuse tests that
already cover removing a folder and a page.
Expensive: a persistent history, `Ctrl+Z` across pages, and timed snapshots need a
new store beside `deck.json`, a policy for how long it lives, and a restore screen.
