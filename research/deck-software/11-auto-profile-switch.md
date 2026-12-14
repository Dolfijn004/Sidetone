# Switching by itself

How Elgato Stream Deck changes layout when an app comes to the front, and what a
user does to set it up.

## What the Elgato app does

- The feature is called **Smart Profiles**. A profile is linked to one program, and
  the deck shows that profile while the program is the foreground application:
  "A Smart Profile automatically switches the active profile on Stream Deck based
  on the program in focus." (Elgato, Smart Profiles guide.)
- The link is set in the app, not on a key: gear icon, **Profiles** tab, select the
  profile, open the **Application** drop-down, pick the program. The program has to
  be running for it to appear in the list, recently used programs are listed
  automatically, and when a program is missing the app may need to run as
  administrator. (Elgato, Smart Profiles guide; Elgato help article.)
- Nothing works while the editor window is open or in front. Users have to close or
  minimise the Stream Deck window before the switch happens, which is the single
  most common "it does not work" report. (Arise Create guide; a Japanese
  troubleshooting post repeats the same cause.)
- One program maps to one profile. The app warns when two profiles claim the same
  program, and tells the user to use pages or folders for more layouts instead.
  (Arise Create guide.)
- A browser counts as one program: the linked profile appears for every window of
  that browser, not for one site or tab. (Arise Create guide.)
- On Windows, Microsoft Store (UWP) programs are not supported, and Elgato says it
  cannot guarantee compatibility with them. (Elgato Smart Profiles guide; help
  article.)
- The way back is either the default profile, marked with **Make this my default
  profile** in the Profiles tab, or a **Switch Profile** key that jumps to a named
  profile by hand. (Elgato, Download and use Profiles; SideshowFX guide.)
- Games are the same mechanism: Elgato's own gaming article tells players to link a
  profile to the game so the layout follows it, and notes that a profile can also
  need a matching deck model. (Elgato, Stream Deck for gaming.)
- Elgato states that games launch and focus like any other program, so a game with a
  launcher may need the launcher's program linked instead, or both. Community
  write-ups report that multiple installed versions, unusual permissions and
  application updates can make the link go stale. (RottenWifi guide.)

## Sources

- Elgato, How to set up Smart Profiles: https://www.elgato.com/us/en/explorer/products/stream-deck/smart-profiles-stream-deck
- Elgato help, Stream Deck Smart Profiles: https://help.elgato.com/hc/en-us/articles/360053419071-Elgato-Stream-Deck-Smart-Profiles
- Elgato, Download and use Profiles (default profile, application link): https://help.elgato.com/hc/en-us/articles/33556495589905-Elgato-Stream-Deck-Download-and-use-Profiles
- Elgato, Stream Deck for gaming (Smart Profiles for games): https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-use-stream-deck-for-gaming-hotkeys-profiles-and-plugins
- Elgato, Be more productive with Stream Deck (set up automatic switching): https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-be-more-productive-with-stream-deck
- Arise Create, Smart Profiles guide (window must be minimised, one app per profile, browser counts as one app): https://arise-create.de/en/knowledge/stream-deck-smart-profiles
- SideshowFX, Switching Profiles (Switch Profile key as the manual way between profiles): https://www.sideshowfx.net/news/2023/2/24/switching-profiles
- RottenWifi, Stream Deck hacks (link can go stale after updates): https://blog.rottenwifi.com/the-verges-favorite-stream-deck-hacks-smart-profiles-multi-actions-and-more
- プログラム学習帳, Smart Profile not switching (minimise the editor first): https://prog.temochic.com/windows-stream-deck-test-smart-profile-after-minimize
- Matthew Cassinelli, Smart Profiles swap the layout (independent, macOS view): https://matthewcassinelli.com/smart-profiles-swap-your-stream-deck-layout-automatically-when-switching-apps

## What Sidetone can copy

Benefit for a first-time user: the deck is right without a single setup step they
have to remember. A Discord user opens Discord and sees the Discord sounds; they
never learn that pages exist, which is the same reason Elgato calls this its most
important feature.

Smallest useful copy, in two parts:

1. **A page can name an app.** One line in the Pages card per page: "Show this page
   when …" with a picker of the programs a sound card already knows how to route
   audio for. Empty means "never by itself". This is the same shape as the existing
   per-app routing choice, so the picker and the stored data cost almost nothing.
2. **The deck says why the page changed.** When a page is shown because an app is in
   front, the card head says `Front: Discord · page Meeting`, and the first manual
   press on a page key holds that page until the next app change. Without this line
   an automatic turn looks like a bug.

Sidetone already has the manual way back: **Back** on the bar goes to the first
page, so no extra profile-switch key is needed. A rule list (one app per page, no
duplicates) keeps the model as simple as Elgato's.

The unknown that decides the cost: the deck layer must read the foreground program.
If the audio side of Sidetone already asks Windows which program owns a stream, the
same helper can be reused with a 2 second poll. If there is no such helper, that
part is the work, not the page field.

## Cost

Cheap for the page field, the rule list and the card line: one field per page, one
poll, no new format beyond a program name in `deck.json`.
Expensive if the app has no way to ask Windows for the foreground program, because
that needs a small native or PowerShell helper and a decision on what to do when
several pages claim the same program.
