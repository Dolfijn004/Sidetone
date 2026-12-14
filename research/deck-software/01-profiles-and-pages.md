# Profiles and pages

## What the Elgato app does

**Two levels, and the user is told which is which.** A profile is a complete set of keys
for one situation: editing, meetings, one game. A page is one more screen of keys inside
that profile. Elgato's own help defines pages as a feature of a profile, added in Stream
Deck 5.1, and caps a profile at **10 pages**
(<https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages>). There
is no cap on the number of profiles; the 10-page limit is what pushes users to profiles
for a second context
(<https://www.reddit.com/r/elgato/comments/1syucc5/stream_deck_xl_doubt_regarding_pages>).

**A new page arrives with its own navigation.** The user presses **+** under the canvas.
Elgato keeps one key free for the **Next Page** action it places itself: a page can only
be added when a key is empty, and that key is then taken by the action. Pages 2 to 9 get
**Next Page** and **Previous Page**; the last page only gets **Previous Page**. The
buttons can be moved, and a page with none of them has no way off it except another key
the user assigned. Deleting a page renumbers the pages after it
(<https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages>).

**Four page actions, not one.** Next Page, Previous Page, **Go To Page** (a page picked in
the property inspector) and **Page Indicator**, which shows the current page number on a
key and does nothing when pressed
(<https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages>). The
indicator is how a user answers "where am I" without pressing anything, and Go To Page is
how a user builds a real start screen instead of walking through pages one by one.

**Switching profiles.**

- From the app: gear icon, **Profiles** tab, pick a profile in the list. The same panel
  renames a profile (double click), links it to an app, and has **Make this my default
  profile**
  (<https://help.elgato.com/hc/en-us/articles/33556495589905-Elgato-Stream-Deck-Download-and-use-Profiles>).
- From the deck: the **Switch Profile** action on a key, with a device and a profile
  picked in the property inspector; on the Plus it can also name a page
  (<https://help.elgato.com/hc/en-us/articles/360059908112-Elgato-Stream-Deck-Switch-Profiles-On-One-Stream-Deck-using-Another-Stream-Deck>,
  <https://www.sideshowfx.net/stream-deck-how-to-guide>). A key that switches to "Next
  Profile" also exists.
- Automatically: a **Smart Profile** is a profile linked to an application; Stream Deck
  switches when that app comes to the front, and switches back when it leaves
  (<https://help.elgato.com/hc/en-us/articles/360053419071-Elgato-Stream-Deck-Smart-Profiles>).

**Profiles are tied to hardware and OS.** A shared profile is built for one device type
and one operating system, so a profile for a 15-key deck does not fit a 32-key deck
(<https://docs.elgato.com/stream-deck/profiles/getting-started>). That is a warning for
anyone who shares layouts, not a feature.

One disagreement worth knowing: Elgato's help says the Next and Previous Page actions are
placed automatically and "cannot be deleted", then says they can be deleted or moved. A
user guide reports that deleting one leaves the page without navigation
(<https://www.sideshowfx.net/stream-deck-how-to-guide>). The honest reading is that they
are normal actions that arrive by default, and the page has no other way out.

## Sources

- <https://help.elgato.com/hc/en-us/articles/4410312027277-Elgato-Stream-Deck-Pages>
- <https://help.elgato.com/hc/en-us/articles/360053419071-Elgato-Stream-Deck-Smart-Profiles>
- <https://help.elgato.com/hc/en-us/articles/33556495589905-Elgato-Stream-Deck-Download-and-use-Profiles>
- <https://help.elgato.com/hc/en-us/articles/360059908112-Elgato-Stream-Deck-Switch-Profiles-On-One-Stream-Deck-using-Another-Stream-Deck>
- <https://docs.elgato.com/stream-deck/profiles/getting-started>
- <https://www.sideshowfx.net/stream-deck-how-to-guide>
- <https://www.reddit.com/r/elgato/comments/1syucc5/stream_deck_xl_doubt_regarding_pages>

## What Sidetone can copy

**Benefit for a first-time user:** a new page already works. Sidetone adds a page and the
automatic navigation bar covers it, so a user never gets stuck on a page with no way back.
Two things are missing that Elgato users rely on every day.

1. **Go To Page, in the key menu.** Today the menu offers Page back, Back and Page on. A
   user with four pages wants a start key that jumps to page 1, or to "Sounds". Add a
   pick of an exact page under Navigation, storing `page:<index>` in the key value, and
   let it act like the other navigation jobs. This is the smallest change with the largest
   gain: one more value, one more branch in the press handler, one more menu group.
2. **A page indicator key.** Elgato's indicator answers "where am I" without a press. In
   Sidetone the deck drawing and the Pages card already say it, but the deck itself does
   not. A key that draws the page name and number, and does nothing when pressed, is a
   new kind of key value (`page:here`), or simply a read-only plate in the drawing.

**What not to copy:** the 10-page cap, and pages that can only be reached by walking
through them. Sidetone allows 32 pages and a bar in a fixed place; that is already kinder.

## Cost

Cheap for Go To Page and for the page indicator: both are one new key value, one menu
entry and one plate picture, with no new storage and no new IPC message.
Expensive for switching profiles from a key: profiles are separate files today, so a key
that loads another profile needs a profile store, a save of the current one, and a rule
for what happens to unsaved changes.
