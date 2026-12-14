# A virtual deck

A virtual deck is a board that is drawn by software instead of built from keys and
screens. Elgato sells two kinds: **Stream Deck Mobile**, which runs on a phone or tablet,
and **Virtual Stream Deck**, which is a window on the PC that shows the board in software.

## What the Elgato app does

**Stream Deck Mobile turns a phone or tablet into a deck.**

- The desktop Stream Deck app must run on a PC or Mac. Elgato states plainly that the
  mobile app does not work without it: "Stream Deck Mobile requires a computer with the
  Stream Deck desktop app installed to function properly", because the desktop app holds
  the actions and the profiles.
- The phone and the computer must be on the same local network, behind the same router.
  Pairing is done from the device dropdown in the desktop app: choose "Add Mobile Device",
  a QR code appears, and the phone scans it.
- Minimum versions: Stream Deck 6.3 or newer on the computer, Stream Deck Mobile 2.0 or
  newer on the phone, iOS/iPadOS 15.0 or newer, or Android 9.0 or newer. The desktop side
  is Windows 10 or newer, or macOS 10.15 or newer.
- Six keys are free and stay free, with no trial. The paid Pro tier raises that to 64 keys
  on iOS/iPadOS, adds a custom background and a custom layout (5x3, 8x8, one big key), and
  a tablet can run two instances side by side for up to 128 keys on screen.
- The mobile deck uses the same profiles, pages, folders, plugins, multi actions and Smart
  Profiles as a hardware deck. Elgato's own comparison table lists Stream Deck Mobile with
  up to 64 configurable keys and the same feature ticks as the MK.2.
- Connection trouble is nearly always the network: a Wi-Fi network that isolates clients,
  a firewall or antivirus rule, or Windows treating the network as Public. Elgato advises
  an Ethernet cable for the host and switching the Windows network profile to Private.
  On Apple hardware the iPad can pair over USB instead of Wi-Fi, which is faster and more
  stable.

**Virtual Stream Deck is the other way round: a window on the computer.**

- It shows up to 64 keys on the PC screen, with the same profiles, pages and folders, and
  it needs a real Stream Deck device connected to unlock it. It exists for a second board
  on screen, not for a phone.

## Sources

- Elgato, "Stream Deck Mobile 2.0 — Getting Started": requirements, QR pairing, the note
  that a computer is required. https://help.elgato.com/hc/en-us/articles/16786832942221-Elgato-Stream-Deck-Mobile-2-0-Getting-Started
- Elgato, "Stream Deck Mobile — System Requirements": same-router rule and versions.
  https://help.elgato.com/hc/en-us/articles/17162153663117-Elgato-Stream-Deck-Mobile-System-Requirements
- Elgato, "Stream Deck Mobile — Pairing": the device dropdown and "Add Mobile Device".
  https://help.elgato.com/hc/en-us/articles/360040314512
- Elgato, "Pairing and Connection Troubleshooting": local Wi-Fi, firewall, Public to
  Private network profile, Ethernet for the host.
  https://help.elgato.com/hc/en-us/articles/360030677052-Elgato-Stream-Deck-Mobile-Pairing-and-Connection-Troubleshooting
- Elgato, "Use Stream Deck for free with Stream Deck Mobile": six free keys, Pro to 64.
  https://www.elgato.com/explorer/products/stream-deck/how-you-can-use-stream-deck-for-free
- Elgato, "Stream Deck Mobile vs Virtual Stream Deck": what each one is and needs.
  https://www.elgato.com/us/en/explorer/products/stream-deck/virtual-stream-deck-and-stream-deck-mobile-what-are-the-differences
- Elgato, "Device Comparison": Stream Deck Mobile row, 64 keys, folders and Smart Profiles
  supported. https://help.elgato.com/hc/en-us/articles/4422903730573-Elgato-Stream-Deck-Device-Comparison
- Engadget, "How to use your old tablet to build a live streaming setup": independent
  walkthrough, the same network is required, firewall and Public profile traps, USB
  pairing on Apple hardware. https://www.engadget.com/2304970/how-to-build-live-streaming-setup-with-old-tablet

## What Sidetone can copy

**Benefit for a first-time user.** A second deck without buying one. Merlijn already has a
PC and a phone; a soundboard that opens on the phone in the same Wi-Fi is a board next to
the desk, on the couch, or in the hand of a co-host. For a streamer this is the difference
between one board and two, for the price of nothing.

Sidetone is closer to this than Elgato is: the Deck page already draws the board from a
snapshot (`DeckSnapshot`), and a key press already goes through one IPC call. A phone page
does not need a new model, only a second place to draw the same snapshot.

**The smallest implementation that is worth it.**

1. Serve one static page from the main process on `127.0.0.1` and on the LAN address, with
   a random token in the URL. The page loads the same built renderer, mounts the deck in a
   touch layout (bigger keys, no cards, no settings), and opens one WebSocket.
2. The socket sends the snapshot down and key presses up. `setDeckControl`, `setDeckPage`
   and `setDeckFolder` already exist; the socket only has to call the same controller.
3. Show the URL as a QR code on the Deck page, exactly like Elgato's "Add Mobile Device".
   That is the whole pairing story: scan, and the board is there.
4. Keep it to the local network and refuse a request without the token. Say so on the page.

What not to copy: an account and a subscription, and a cloud relay. Elgato needs those for
its own reasons; a soundboard on one PC does not.

## Cost

Expensive: a second surface over the network needs a server, a socket, a token, a touch
layout, reconnection and a firewall note for Windows, and it must never let the board lock
up when the phone sleeps. Cheap only if it starts as a read-only mirror (the phone shows
the board and presses keys, and every setting stays on the PC), because then nothing on the
phone can put the board in a state the PC does not know.
