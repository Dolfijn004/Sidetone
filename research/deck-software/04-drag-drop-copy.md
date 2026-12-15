# Drag, drop, copy and paste

How the Elgato Stream Deck app moves a key: inside one page, between pages, and
between profiles.

## What the Elgato app does

**Adding a key.** The action list sits on the right and the board on the left. A user
drags an action from the list onto a key, or onto a folder, and the key takes it
(Elgato quick start guide).

**Moving a key inside one page.** The same drag works on the board itself: pick up a
key and drop it on an empty key. Two independent guides say that a drop on an occupied
key swaps the two keys instead of overwriting one, so no action is lost. Elgato's own
help pages do not state this rule, so treat the swap as likely, not as documented.

**Moving a key to another page.** There is no drag between pages. The user right-clicks
the key, chooses Copy, goes to the other page, right-clicks an empty key and chooses
Paste. The official quick start guide names the right-click menu as the place for
"copy, delete, or move". One guide notes that the copy and paste keyboard shortcuts
exist but "sometimes" do not work, so the menu is the reliable road.

**One item at a time.** Copy and paste handle a single key, except that a whole folder
can be copied, which moves many keys in one go. This is the reason guides call it
"cumbersome and time consuming" when a user wants to carry a layout to another profile.

**Pages and folders as a whole.** Stream Deck 6.6 added copy and paste of entire pages.
The same release lets a user copy a folder and paste it as a page, or copy a page and
paste it as a folder, so a layout can change shape without rebuilding it. Elgato also
keeps backups: 6.6 notes "automatic backup and recovery in the event of data loss".

**Between profiles.** Copy and paste works across profiles too, on the same computer.
For another computer or another person, Elgato added Action Sharing in 6.8: drag one
action from the board to the desktop to export it, or right-click and choose *Export
Action*; drag the file back onto a key, or right-click and choose *Import Action*. A key
action cannot be dropped on a dial, and a dial action cannot be dropped on a key. A
missing plugin shows a question mark, and linked files such as MP3s are not included.

**A caution about layout size.** A profile holds at most 10 pages, and pages 2 to 9 come
with *Next Page* and *Previous Page* already placed. Pinned actions stay on the same
position on every page, which is Elgato's answer to "I need this key everywhere" and
removes some of the need to copy keys by hand.

## Sources

- Elgato, Stream Deck quick start guide (drag actions onto keys, right-click to copy, delete or move): https://www.elgato.com/us/en/explorer/products/stream-deck/elgato-stream-deck-quick-start-guide
- Elgato, Pages (10 pages per profile, automatic Next/Previous Page): https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages
- Elgato, Stream Deck 6.6 release notes (copy and paste pages; folder to page and back; backup and recovery): https://help.elgato.com/hc/en-us/articles/26005306818701-Elgato-Stream-Deck-6-6-Release-Notes
- Elgato, Action Sharing (export by dragging to the desktop, import by dragging onto a key, key and dial limits): https://help.elgato.com/hc/en-us/articles/29655138607505-Elgato-Stream-Deck-Action-Sharing
- Elgato, Pinned Actions and Folders: https://help.elgato.com/hc/en-us/articles/26638431612429-Elgato-Stream-Deck-Pinned-Actions-and-Folders
- SideshowFX, Stream Deck Customization Part 1 (drag to move; a drop on an occupied key swaps; copy and paste one key at a time; shortcuts sometimes fail): https://www.sideshowfx.net/news/2022/1/22/stream-deck-customization-part-1
- SideshowFX, How to Customize Stream Deck (copy a key or a folder to another page): https://www.sideshowfx.net/how-to-customize-stream-deck
- Mudspike forum thread on Stream Deck profiles (copying between profiles is slow in the vendor app; a third-party editor is preferred): https://forums.mudspike.com/t/elgato-stream-deck-questions-tips-tricks-profiles-guides/17292

## What Sidetone can copy

Benefit for a first-time user: today a key lives on one page only. To use the same sound
on a second page, the user picks the sound again in the menu, and to move it they clear
it and pick it again. Copy and move remove that repeat, which is the most common edit
after the first page is full.

Smallest implementation: two more lines in the key menu, *Copy to page…* and *Move to
page…*, each opening the list of pages. A key value is already a plain string in
`deck.json`, so a copy is "write the same value on the target page" and a move is "write
it there and clear it here". Both fit in `setControlSound` and need one new message.

What not to copy: export by dragging to the desktop. Sidetone already exports a whole
profile, and one action file is a second format to keep.

## Cost

Cheap. It is one menu entry, one small state change and two tests; no new panel, no new
file format, and the undo that already exists covers a wrong move.
