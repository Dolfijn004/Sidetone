# What makes a deck tool good to set up

Fifteen questions about deck setup software, answered in the files beside this one.
Fourteen were answered by research subagents in three waves; question 15 was answered
by the lead chat after the account limit refused the last slot. Every claim in those
files carries a source URL.

The screen we are improving is Sidetone's Deck page: it draws the board, and a key
holds a sound, a folder or a navigation job.

## Ranked by how much it helps a first-time user

| # | Finding | File | Why it helps someone new | Cost | Status |
|---|---------|------|--------------------------|------|--------|
| 1 | A search field in the action list narrows it as you type, and the arrow keys and Enter keep working on the short list | 05 | A library of 80 clips makes an unsearchable menu useless; two letters fix it | cheap | **done in PR #14** |
| 2 | Where you are, shown once, and what the deck cannot show | 01, 03, 08 | The user sees `Main / Taunts` and "this deck has 6 keys, this page uses 12" before pressing anything | cheap | **done in PR #14** |
| 3 | Undo covers a deleted page or folder, not only a key | 14 | Elgato has no undo at all; one wrong click costs an evening | medium | listed |
| 4 | A folder closes itself after a one-shot sound | 03 | A user cannot get lost inside a folder of taunts | medium | listed |
| 5 | Go To Page, so a key can jump to a named page | 01 | A start key that always goes home is the first thing a user looks for | medium | listed |
| 6 | A shared board arrives complete or with a named gap ("sound missing: Air horn") | 10 | Never a silently half-empty deck after an import | medium | listed |
| 7 | Copy or move a key to another page from its menu | 04 | The most common edit after the first page is full | medium | listed |
| 8 | A title the user can change per key | 09 | The look belongs to the sound now; a user cannot rename a key | medium | listed |
| 9 | A page that follows the app in front | 11 | The deck is right without setup, which Elgato calls its most important feature | expensive | listed |
| 10 | A phone or browser as a second deck over the local network | 07, 15 | A second deck without buying one | expensive | listed |
| 11 | A chain of actions on one key, with waits | 02, 15 | One press for a small routine | expensive | listed |
| 12 | The meaning of each encoder written under it | 12 | A user sees what a twist does without trying it | cheap | listed |
| 13 | A strip-like row of values above the encoders | 13 | The volume and the pointed slot become readable | cheap | listed |
| 14 | Dial stacks: several actions on one dial | 12 | One dial for more than one job | expensive | listed |
| 15 | Several decks at once, each with its own board | 08 | Only matters to a user with two decks | expensive | listed |

## Cheap and clearly better: done in PR #14

1. **Search in the key menu** (finding 1). The menu gets a find field above the
   groups. Typing narrows the sounds, folders and navigation lines while the arrow
   keys and Enter work on what is left; Escape clears the text before it closes the
   menu. The filter is a pure function over the menu model, so it is tested without a
   screen.
2. **The path of the board in the card head** (finding 2). The head of the drawing
   says `Main`, or `Main / Taunts` inside a folder, so Back has a visible destination.
3. **A deck that shows fewer keys says so** (finding 2). When the page uses keys the
   connected deck cannot show, the card says how many, instead of leaving them
   silently out of reach.

## Cheap, not done yet

- The meaning of each encoder under its tile (12).
- A strip-like line of values above the encoders (13).
- Say in the README, with a test behind it, that the board is a plain file (15).

## Expensive, list only

- Undo for a deleted page or folder (14): the page cannot restore a removed page
  today, because the main process owns that state; it needs a change over IPC.
- A folder that closes itself (03): needs a setting in `deck.json` and a timer.
- Go To Page (01) and copy or move a key to another page (04): new key values and a
  second list in the menu.
- A missing sound that keeps its key and shows a warning (10), and a title per key
  (09): both change the state file and the drawing.
- A page that follows the app in front (11): needs a foreground-app watcher that keeps
  running while the window is closed.
- A phone or browser deck (07, 15) and action chains (02, 15): both change how presses
  travel or what a key holds.
- Dial stacks (12) and several decks at once (08): no deck in Sidetone's list has a
  strip, and two decks is a two-deck problem.

## How the ranking was made

First the benefit for someone who opens the Deck page for the first time: does it
help them place a sound, find it again, or get back where they were. Then the cost in
this code base: a pure function and a few elements is cheap; a new state field, an IPC
message or a network listener is not. A finding only moves up when both are good,
which is why the phone deck and auto-switching wait, although they impress more.
