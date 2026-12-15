# Finding an action

How Stream Deck users find an action, and what Sidetone's key menu should copy from it.

## What the Elgato app does

**One list, on the right.** The window is the board on the left and the action list on
the right; the user drags an action from that list onto a key and then edits it. The
Quick Start Guide says exactly that: actions are dragged "from the right panel" and
dropped "onto your desired keys on the left".

**Categories, not a plain alphabetical dump.** Since Stream Deck 6.0 some actions sit in
categories "for easier discoverability", named in the release notes as *Multi Action*
and *Navigation*. Each plugin adds a category of its own, so the list is a short set of
headings with that plugin's actions under each.

**A search field.** The action list has a search bar that filters the installed
actions. Elgato's Action Wheel guide tells the user to find the action "under the
Stream Deck category" and adds: "You can also use the search bar to locate Action
Wheel."

**Store search came later, inside the same list.** Stream Deck 7.1 (December 2025)
added "In-App Marketplace Search": the user can "browse recommended plugins and search
for plugins right inside the action list", and one click installs a plugin once signed
in. When a search finds nothing installed, the next step is offered in place.

**Two lists, one per control kind.** On a Stream Deck + the panel has a Keys tab and a
Dials tab, so a dial action is never mixed into the key list.

**Favourites are pins, not a recent list.** From 6.6 a user can pin an action or a
folder (right-click on the canvas, or the Pinned icon). A pinned action "will appear on
every page with an empty key for that profile". That is the closest thing to a short
list of what this user uses often, and the user chooses it explicitly.

**"Recently Updated" exists as a sort; "Recently used" does not.** One Reddit user who
could not find a plugin action reported finding it "in 'Recently Updated'". I could not
open that thread (the fetch failed), so that is one user's report, not documentation.
Elgato's help pages describe categories, the search bar, pins and the store search;
none describes a recently used actions list.

**Search inside an action's own settings.** The Open Application action (6.9) "shows a
searchable list of installed programs - no file path hunting required". Elgato uses the
same pattern twice: a long list gets a search field at the moment the user picks from it.

## Sources

- Elgato, Stream Deck 6.0 Release Notes (categories in the action list):
  https://help.elgato.com/hc/en-us/articles/10632177443725-Elgato-Stream-Deck-6-0-Release-Notes
- Elgato, Stream Deck + Action Wheel (the action list search bar, Keys/Dials tabs):
  https://help.elgato.com/hc/en-us/articles/28742375481997-Elgato-Stream-Deck-Action-Wheel
- Elgato, Stream Deck 7.1 Release Notes (plugin search inside the action list):
  https://help.elgato.com/hc/en-us/articles/41533810232721-Elgato-Stream-Deck-7-1-Release-Notes
- Elgato, Pinned Actions and Folders (pins appear on every page, 6.6+):
  https://help.elgato.com/hc/en-us/articles/26638431612429-Elgato-Stream-Deck-Pinned-Actions-and-Folders
- Elgato, Stream Deck 6.9 Beta Changelog (Open Application has its own searchable list):
  https://help.elgato.com/hc/en-us/articles/34177552106385-Stream-Deck-6-9-Beta-Changelog
- Elgato, Quick Start Guide (drag from the right panel):
  https://www.elgato.com/us/en/explorer/products/stream-deck/elgato-stream-deck-quick-start-guide
- User report on categories, alphabetical sorting and "Recently Updated" (thread not
  readable at the time of writing):
  https://www.reddit.com/r/ElgatoGaming/comments/bhdwdh/stream_deck_cant_see_list_of_all_possible_more/

## What Sidetone can copy

Sidetone's key menu already groups by kind (Sounds, Folders, Navigation, Empty), which
is Elgato's category idea. What it lacks is a way through a long sound list: today the
Sounds group is one long scroll, and a library of eighty clips makes the menu useless
for a first-time user. Typing two letters of the clip name and seeing a short list is
the one thing that makes the menu feel like a tool instead of a wall.

Smallest implementation:

1. A filter row at the top of the menu body, focused when the menu opens. Typing
   filters the Sounds and Folders lines on a case-insensitive substring; a group with
   no match is hidden, and an empty result shows one line: "No sound matches".
2. Arrow keys and Enter keep working on the filtered list, so the existing keyboard
   path needs no second version. Escape clears the filter first and closes the menu on
   a second press, so a mistyped letter costs nothing.
3. Keep the four group headings; a filter removes lines, never a group with a match.
4. Optional: a "Last used" group of the five most recent picks, kept in `deck.json`
   for the user who plays the same three clips every night.

What does not transfer: the store search (no store) and per-plugin categories (one
library).

## Cost

Cheap: the filter is one input, one predicate over the menu model and the existing
stepMenu path, with pure tests for the filter and the visible lines.
Cheap: the "Last used" group is one array in the deck state and one extra group.
