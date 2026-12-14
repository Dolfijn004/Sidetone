# Other deck tools

Question: what do Deckboard, OpenDeck and Bitfocus Companion do better than the
Elgato app when a user sets up a deck, and what do they do worse?

Written by the lead chat: the fifth slot of wave C was refused by the account limit
(ten subagents were already running), so this question was researched directly.

## What the other tools do

### Bitfocus Companion

- It works without hardware. Companion ships a built-in deck emulator and a web page
  for touch screens, and it can also fire buttons over OSC, TCP, UDP, HTTP, WebSocket
  and ArtNet. "You don't need an actual stream deck to use it." (1)
- A button runs a **stack of actions**, each with its own delay, and it has action
  logic (conditions), duration groups (different behaviour per press length), latching
  with separate key-down and key-up actions, and feedback that shows device state on
  the button. (1) (2)
- It is built for many surfaces at once: several decks and other panels connected
  together, plus a Satellite API for remote surfaces. (1) (2)
- All setup happens in a browser over the network, so the setup screen can sit on a
  second computer. (1)
- It is deeper than most users need: a 700+ module catalogue and a setup screen that a
  reviewer describes as looking "like a control panel from a mixing truck". It has no
  audio mixing of its own and no sound library; it is a control surface, not a
  soundboard. (3) (4)
- Since v4.3.0 each surface (deck model) is its own module, so a new deck model no
  longer waits for a Companion release, and a surface can be disabled so it can share
  the hardware with another app. (5)

### OpenDeck (nekename)

- Runs on Linux, Windows and macOS and supports the majority of plugins made for the
  Elgato SDK, including Windows-only plugins through Wine. (6)
- Profiles are plain files that move between operating systems unchanged, which is its
  answer to vendor lock-in. (6)
- It has multi actions, toggle actions, brightness control, and profiles that switch
  with the app in front. (7)
- Weaker: no import of Elgato profiles, few starter templates, and a review reports
  that rotary knobs are not really supported by its plugins, which defeats a Deck +.
  The same review calls its interface "extremely dated". (8)
- Name clash: a second, unrelated project also called OpenDeck is an OBS-only virtual
  deck with pages, quick search, and undo/redo. (9)

### Deckboard

- The deck is a phone. A server app runs on Windows or Linux, the deck is an Android
  app, and they meet over local Wi-Fi by typing an IP address or scanning a QR code. (10)
- Buttons are macros with an image and a label: keyboard macro, open website, open
  folder, media controls, run an executable, Twitch chat, Spotify playlist, and OBS or
  Streamlabs scene and stream control. (10)
- The free grid is 4 x 3 (twelve buttons); a 15 x 15 grid is the paid tier, and there
  is no plugin ecosystem of its own. (10)
- What it proves is the value of the pairing step: QR code, no account, no cable. (10)

## Sources

1. Bitfocus Companion, product page with the feature list: <https://bitfocus.io/companion>
2. Bitfocus Companion user guide, introduction: <https://companion.free/>
3. Unstore, "Best Elgato Stream Deck alternatives in 2026": <https://unstore.io/discover/best-elgato-stream-deck-alternatives-desktop>
4. The Lone Geek, "Quick review of stream deck softwares", 2026-02-08: <https://www.thelonegeek.net/blog/2026-02-08-quick-review-of-stream-deck-softwares>
5. Bitfocus Companion v4.3.0 release notes (surface modules, enable/disable): <https://companion.free/whats-new/v4-3-0>
6. OpenDeck repository and its "Why use OpenDeck?" section: <https://github.com/nekename/opendeck>
7. Taurilanzi, "Stream deck on Linux in 2026: the apps compared": <https://taurilanzi.com/en/blog/stream-deck-linux>
8. The Lone Geek review, OpenDeck section (no profile import, dated interface, no knob support): <https://www.thelonegeek.net/blog/2026-02-08-quick-review-of-stream-deck-softwares>
9. The other OpenDeck, an OBS virtual deck: <https://github.com/JWCow/OpenDeck>
10. Deckboard repository: <https://github.com/rivafarabi/deckboard>

## What Sidetone can copy

The three tools each beat Elgato on one thing, and none of them is a soundboard.

1. **Setup without hardware** (Companion, Deckboard). Benefit for a first-time user:
   the board appears on the screen they already have, and a second person can hold it.
   Sidetone already draws the whole board from a snapshot and already sends a press
   through one call, so a browser page over the local network is the natural next step.
   Smallest implementation: one local HTTP listener that serves the Deck drawing as a
   touch page with a token in the URL, one WebSocket for presses, and the address shown
   as a QR code on the Deck page. Expensive, but it is the biggest structural win in
   this research.
2. **A stack of actions on one key** (Companion). Benefit: one press for a small
   routine. Smallest implementation in Sidetone: `chain:<id>` as a fifth key value, a
   flat list of steps with a wait in milliseconds, and one timer per key. Expensive;
   list only.
3. **The board is a plain file** (OpenDeck). Benefit: a user is never locked in, and a
   shared board is a file they can read. Sidetone already stores `deck.json` and the
   profile as plain JSON, so this is a claim to make in the README with a test behind
   it, not a feature to build. Cheap.
4. **A setup screen that fits the job** (the lesson from all three). Companion is
   powerful and hard to start with; Deckboard is easy and shallow. A first-time user
   needs the easy path first: search the actions, see what a key does, get out. That is
   the same conclusion as the other fourteen files, and it is what PR #14 acts on.

## Cost

Cheap: the file-first promise, and saying plainly what each key does (labels, path,
deck fit). Expensive: a phone or browser deck, and action chains; both change the
transport or the state model, not only the page.
