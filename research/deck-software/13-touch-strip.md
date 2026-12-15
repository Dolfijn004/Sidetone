# The touch strip

## What the Elgato app does

The Stream Deck + has eight LCD keys, four endless dials that press in, and one LCD strip
above the dials: 108 × 14 mm, 800 × 100 px (`help.elgato.com` touch strip page; the maker
documentation lists the same 800 × 100 px "Window Image" for the HID protocol).

**It is not a key.** A strip segment is a quarter of the strip, 200 × 100 px, and it
belongs to the dial below it. A plugin gets one quarter, not the whole strip; to paint the
full width every quarter must come from the same plugin and be updated one by one
(`docs.elgato.com` touch strip layout). A dial plus its quarter is called an "Encoder"
(`docs.elgato.com` dials guide).

**A user does not put an action on the strip.** The action is dragged onto a dial in the
Dials tab, and the strip then shows what that dial controls. Pressing the dial and tapping
the segment above it do the same thing (`help.elgato.com` dials introduction). Tom's
Hardware states the limit plainly: "the touch strip's functionality cannot be programmed
separately from the dials".

**Three gestures.**

- **Tap**: the same as a dial press. Elgato's own example: a brightness dial on the strip
  turns the selected light on or off.
- **Tap and hold**: a second function, when the action offers one. Example given: a zoom
  dial resets to the default zoom.
- **Swipe left or right**: turns to the page before or after, and needs two pages or more.

**Three layers of looks.** The strip is customised as dial action icon, dial background and
strip background; the strip background is set by right-clicking the strip in the app.

**What the strip shows.** Content comes from layouts. The built-in ones are Icon, Canvas,
Value, Indicator, Gradient indicator and Double indicator (`docs.elgato.com` dials guide),
so a segment normally shows a name, an icon, a number and a bar or gauge rather than a
free-form button face.

**Events a plugin receives** (`docs.elgato.com` plugin reference): `touchTap` with a `hold`
flag and a tap position, `dialRotate` with `ticks` and a `pressed` flag, and
`dialDown`/`dialUp`. That is where tap, hold and press come from; the strip itself has no
press event of its own.

**Two side effects that matter for setup.** A dial can hold a stack of several features
that you cycle by pressing the dial, and because the press is then used for cycling, the
press function moves to the tap on the strip (Tom's Hardware). And because the strip swipes
between pages, no key has to be spent on page navigation, which a 15-key deck otherwise
needs (Jonny Elwyn review).

## Sources

- Elgato, Stream Deck + Touch Strip: https://help.elgato.com/hc/en-us/articles/10567698991629-Elgato-Stream-Deck-Touch-Strip
- Elgato, Stream Deck + Dials Introduction: https://help.elgato.com/hc/en-us/articles/10715833118989-Elgato-Stream-Deck-Dials-Introduction
- Elgato SDK, Dials & Touch Strip: https://docs.elgato.com/streamdeck/sdk/guides/dials
- Elgato SDK, Touch Strip Layout (200 × 100 per action): https://docs.elgato.com/streamdeck/sdk/references/touch-strip-layout
- Elgato SDK, Layouts (device sizes): https://docs.elgato.com/streamdeck/sdk/references/layouts
- Elgato SDK, plugin events `touchTap` and `dialRotate`: https://docs.elgato.com/streamdeck/sdk/references/websocket/plugin
- Elgato maker documentation, Stream Deck + HID (800 × 100 window image): https://docs.elgato.com/streamdeck/hid/stream-deck-plus
- Tom's Hardware review (strip cannot be programmed apart from the dials): https://www.tomshardware.com/reviews/elgato-stream-deck-review-more-than-just-buttons
- Windows Central review (touch bar, swipe for pages): https://www.windowscentral.com/accessories/elgato-stream-deck-plus-review
- How-To Geek review (strip is touch sensitive above each dial): https://www.howtogeek.com/858395/elgato-stream-deck-plus-review
- Jonny Elwyn review (swipe for pages, no key spent on navigation): https://jonnyelwyn.co.uk/film-and-video-editing/using-the-stream-deck-for-video-editing-and-colour-grading/

## What Sidetone can copy

Sidetone drives no deck with a strip, so this is about the picture and about the rules that
already hold on the Deck page.

1. **One line of strip-like labels above the encoders on the drawing.** Four short slots
   that say what each dial does and its value, for example `Sounds 65%`, `Slot 3: Bruh`,
   `Master 100%`. A first-time user then understands the encoders without reading the hint
   under them, the same way an Elgato user reads the strip. Cheap: the drawing already
   knows the controls, and the values already come from the app.
2. **Value bars, not button faces.** The built-in layouts are Value, Indicator and
   Gradient indicator, because a dial is about a number between two ends. If Sidetone ever
   shows a dial value, a bar with the number is the honest shape.
3. **Tap does what the press does.** If a strip is ever added, a tap must call exactly the
   dial press action and change nothing else. This is Elgato's rule and it keeps the UI
   predictable; it also means a strip is never a second place to bind an action.
4. **Swipe turns the page.** The Deck page can accept a swipe or a wheel over the whole
   drawing, not only over the page chips, so a trackpad user changes page where the deck
   is. Small change; the page turn call already exists.
5. **A strip frees the navigation keys.** On a deck with a strip, page turning does not
   need screen keys, so the automatic bar could hand its keys back to sounds. Only useful
   once such a deck is driven, so it belongs with the bar policy, not in this round.

## Cost

Cheap: the label line, the value bar and the swipe are a few rules in the drawing.
Expensive: real strip support needs a new HID window image, partial updates and a layout
renderer, and dial stacks on top of that, so list it and do not build it.
