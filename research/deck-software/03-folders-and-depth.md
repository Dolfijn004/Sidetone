# Folders and depth

## What the Elgato app does

A folder is an action. It looks like a key, and pressing it makes the deck show a
second layout. The key that opened it stays behind you, and a Back key returns to the
layout you came from ([Elgato: how to use folders](https://www.elgato.com/explorer/products/stream-deck/how-to-use-folders-stream-deck)).

A user makes one in two ways: right-click a blank key and choose **Create Folder**, or
drag **Create Folder** from the action list onto a key. Dragging an existing action and
choosing **Move to Folder** wraps that action in its own folder
([Elgato: Using Folders](https://help.elgato.com/hc/en-us/articles/360027957912-Elgato-Stream-Deck-Using-Folders)).

Depth. Elgato's own help says: "You can create unlimited subfolders within folders"
(Elgato: Using Folders). Nested folders arrived in Stream Deck 1.4.0 in 2017; before
that a profile could hold 15 folders and no more, and the update made "folders within
folders" possible, which the release coverage calls limitless
([StreamerSquare, 2017](https://streamersquare.com/elgato-stream-deck-1-4-0-nested-folders-profiles)).
So there is no product limit on depth, only a limit on the user's memory.

Getting out. There are three ways out of a folder:

1. The **Back** key. It sits in the top-left slot of every folder and is drawn by the
   app. A user asked to move it and the answer was that the folder's back key is fixed
   ([SoundFlow forum](https://forum.soundflow.org/-5078/move-folder-back-button)).
2. **Hold Return** while a folder is open, which jumps straight to the top level. That
   is Elgato's answer to being many layers deep (Elgato: Using Folders).
3. **Auto Folder Exit**. Since Stream Deck 6.5 a folder can close itself after a key
   inside it runs: the Exit key has an Auto Exit toggle with a delay from 0 to 60
   seconds, set for the whole folder or for single actions
   ([Elgato: Auto Folder Exit](https://help.elgato.com/hc/en-us/articles/22589649057933-Elgato-Stream-Deck-Auto-Folder-Exit),
   [6.5 release notes](https://help.elgato.com/hc/en-us/articles/22500155667469-Elgato-Stream-Deck-6-5-Release-Notes)).
   Elgato names sound clips as the reason for it.

Folders and pages are different things. A profile holds up to 10 pages, and each page
gets Next Page and Previous Page keys placed for you
([Elgato: Pages](https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages)).
A folder has no pages of its own: to grow past one screen inside a folder you make
another folder ([deaf-ray guide](https://game.deaf-ray.com/stream-deck-profile-folder)).
Practical guidance from a user who runs 100+ keys on a 32-key deck: depth is a cost,
not a feature. A folder you have not opened in a month is a dead key, so put things one
press away if they are used daily and two presses away only if used weekly
([Nic's notes](https://notes.nicolasdeville.com/office/elgato-streamdeck)).

## Sources

- https://help.elgato.com/hc/en-us/articles/360027957912-Elgato-Stream-Deck-Using-Folders
- https://www.elgato.com/explorer/products/stream-deck/how-to-use-folders-stream-deck
- https://help.elgato.com/hc/en-us/articles/22589649057933-Elgato-Stream-Deck-Auto-Folder-Exit
- https://help.elgato.com/hc/en-us/articles/22500155667469-Elgato-Stream-Deck-6-5-Release-Notes
- https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages
- https://streamersquare.com/elgato-stream-deck-1-4-0-nested-folders-profiles
- https://forum.soundflow.org/-5078/move-folder-back-button
- https://notes.nicolasdeville.com/office/elgato-streamdeck
- https://game.deaf-ray.com/stream-deck-profile-folder
One disagreement: the Pages page says the Next/Previous Page keys "can be deleted or
they can be moved to different keys", and two lines later that they "cannot be
deleted/removed". The same page contradicts itself, so treat the exact behaviour as
unconfirmed.

## What Sidetone can copy

Sidetone is already one level deep, and Back on the navigation bar closes the folder.
That matches Elgato's model, and it is enough for a soundboard: a folder of taunts does
not need a folder of sub-taunts.

The part Elgato does better is the way out. Two ideas, both for a first-time user:

- **Auto exit after a press.** A folder of one-shot sounds closes itself after the
  sound starts, so a user cannot leave the deck one layer down and wonder where the
  page went. Smallest form: a per-folder `exitAfterMs` in `deck.json`, one timer in
  `electron/deck.ts` that calls `closeFolder` after a press in a folder, and a switch
  in the Folders card. Elgato sets 0–60 seconds per folder and per action; one setting
  per folder is enough to start.
- **Show where you are.** When a folder is open, the Deck page and the deck picture
  should name the path, for example `Main / Taunts`, instead of only `Taunts`. That
  costs one line in the card head and one in the drawing.

Nested folders belong on the list, not in the code: Sidetone's state, profile, drawing
and key count all assume one level, and a soundboard gains little from a third layer.
Back already steps out of a folder before it turns the page, so the existing behaviour
is the same escape hatch as Elgato's fixed Back key, with one advantage: Sidetone lets a
user put Back on any key by hand.

## Cost

Cheap: auto exit after a press and the folder path in the card head. Both are small,
local changes on top of the folder state that exists.
Expensive: nested folders, because state, profile, drawing and the key count all change,
for a benefit a soundboard rarely needs.
