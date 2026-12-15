# Research workers, wave 3

One row per subagent. Question 15 has no subagent: the account limit refused the fifth
slot of wave C while ten subagents were running, so the lead chat researched and wrote
that file itself. Times are the local clock on this PC, 2026-12-14.

Waves: A started 22:58:09, B started 23:00:46, C started 23:03:39. Agents inside one
wave ran at the same time and shared the wave's start; the end is the moment its file
was written.

| # | Subagent | Question | Result in one line | Start | End | Overlapped |
|---|----------|----------|--------------------|-------|-----|------------|
| 1 | profiles | How Elgato organises profiles and pages, and how a user switches | A profile is a full layout of up to 10 pages; pages arrive with page keys; switching is manual, by key, or by app | 22:58:09 | 22:58:48 | yes, wave A with 4 |
| 2 | multi-actions | Chains of actions on one key with delays | One flat list per key with a wait step, a hold time and a gap; it cannot nest | 22:58:09 | 23:00:10 | yes, wave A with 4 |
| 3 | folders | Folders and nested pages, and how deep they go | No depth limit, but three ways out, including Auto Folder Exit after 0 to 60 seconds | 22:58:09 | 22:59:14 | yes, wave A with 4 |
| 4 | drag-drop | Dragging, dropping, copying and pasting keys | Drag inside a page, copy and paste between pages, one key at a time; a page can be copied whole since 6.6 | 22:58:09 | 22:58:50 | yes, wave A with 4 |
| 5 | find-action | Search, categories and recently used | Category headings plus a search field; no recently used list, only pinned actions | 22:58:09 | 23:00:11 | yes, wave A with 4 |
| 6 | action-config | The settings panel of a single action | One property panel for the selected key, saved on change, with required fields marked | 23:00:46 | 23:02:29 | yes, wave B with 4 |
| 7 | virtual-deck | A phone or tablet as the deck | The phone is a remote for the desktop app over the same Wi-Fi after a QR pairing | 23:00:46 | 23:01:23 | yes, wave B with 4 |
| 8 | many-devices | Keeping devices consistent when a profile changes | A separate active profile per device, and a profile belongs to one device type | 23:00:46 | 23:03:11 | yes, wave B with 4 |
| 9 | key-icons | How keys render icon and title | Picture and title belong to the key; a user title beats the plugin's, which beats the default | 23:00:46 | 23:02:45 | yes, wave B with 4 |
| 10 | share-profile | Exporting, importing and sharing a profile | The layout travels, the plugins and linked sound files do not; a missing plugin shows a question mark | 23:00:46 | 23:01:40 | yes, wave B with 4 |
| 11 | auto-switch | Switching profiles when an app comes to the front | One profile linked to one program in Preferences; it follows the foreground window | 23:03:39 | 23:04:19 | yes, wave C with 3 |
| 12 | dials | Dials and encoders of the Plus | A dial action owns the dial and its strip segment: rotate, press, tap, long press | 23:03:39 | 23:04:25 | yes, wave C with 3 |
| 13 | touch-strip | The touch strip and how it differs from a key | The strip is not a key: each segment belongs to the dial under it and cannot be programmed alone | 23:03:39 | 23:04:56 | yes, wave C with 3 |
| 14 | undo-safety | Undo, history and safety after a mistake | Elgato has no undo; Companion has per-page export and scheduled backups | 23:03:39 | 23:04:50 | yes, wave C with 3 |
| 15 | other-tools (lead chat) | What Deckboard, OpenDeck and Companion do better | Setup without hardware and stacked actions, both expensive; the cheap lesson is a setup screen that fits the job | 23:05:00 | 23:06:45 | no: the fifth slot was refused by the account limit |

Ran in this wave: 14 subagents and the lead's own file, 15 files in total. With the five
subagents of the previous wave on this topic, 19 subagents ran for Sidetone's deck work.

## Undo round, waves 1 and 2

Five subagents for the undo work on `feat/deck-undo`, in two waves, because the account
allows ten at once across all chats and the work split into five parts. Wave 1 started
23:32:58; wave 2 started about 23:36:05, right after the lead's integration typechecked.
The end of a row is the moment its file was written. Times are the local clock on this
PC, 2026-12-14.

| # | Subagent | Question | Result in one line | Start | End | Overlapped |
|---|----------|----------|--------------------|-------|-----|------------|
| 1 | history-module | The undo list as a pure module: what does it keep, and how do undo and redo walk it? | `electron/deck-history.ts` with ten entries, a redo list and a `last` event, plus 9 tests. | 23:32:58 | 23:33:20 | yes: with 2 and 3 |
| 2 | undo-styles | What does the line look like, and how does the page make room for it? | Seven rules and a keyframe in `src/styles.css`, with 52px of page padding while the line shows. | 23:32:58 | 23:35:11 | yes: with 1 and 3 |
| 3 | undo-docs | How is undo explained to a user in the README? | A `#### Undo` subsection: the five actions, ten kept, the line, Ctrl+Z, Escape, no restart. | 23:32:58 | 23:33:22 | yes: with 1 and 2 |
| 4 | undo-controller-tests | Does the controller put the board back for each of the five actions, in order, and stop at ten? | `tests/deck-undo.test.mjs`, 10 tests against the real `createDeck` and a temp profile. | 23:36:05 | 23:36:57 | yes: with 5 |
| 5 | undo-page-tests | Does the page show the line, hide it, and leave Ctrl+Z in a name field alone? | 7 tests in `tests/deck-page.test.mjs`, with a fake DOM and a recorded 8000 ms timer. | 23:36:05 | 23:37:04 | yes: with 4 |

The lead did the rest itself: the controller and IPC wiring, the page line and keys, the
two screenshots, and the checks.

## Lumen round, on `feat/deck-lumen`

Three subagents, because the look touched one stylesheet and the four test files that
asserted the old look. The account allows ten at once across all chats, so three fitted in
one wave with room to spare; the lead took `src/deck.ts`, `src/deck-menu.ts` and
`src/deck-layout.ts` itself, since the markup and the palette moved more than the tests.
The lead did not write down the clock times for this round, so the times are left out
rather than guessed.

| # | Subagent | Question | Result in one line | Overlapped |
|---|----------|----------|--------------------|------------|
| 1 | lumen-css | What does the Lumen stage, board, tray and palette look like in the app's own colours, as tokens? | 19 `--deck-*` tokens in `:root` and a Lumen section in `src/styles.css`, replacing the old deck block, with the narrow-window and reduced-motion rules. | no: the tests needed its class names |
| 2 | tests-layout-menu | Do the layout and the palette tests describe the new shape: side keys in a row, dials below, the bar's fixed key, centred placement? | `tests/deck-layout.test.mjs` and `tests/deck-menu.test.mjs` (27 tests) rewritten to the new shape. | yes: with 3 |
| 3 | tests-page-slots | Do the page and slot tests still hold every mechanic, now that the tiles are DOM and the groups moved? | `tests/deck-page.test.mjs` and `tests/deck-slots.test.mjs` (20 tests) follow the tiles and the new group order. | yes: with 2 |

The lead did the rest itself: `src/deck.ts`, `src/deck-menu.ts`, `src/deck-layout.ts`, the
README subsection, the fit loops in the running app, the five screenshots and the checks.

