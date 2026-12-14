# Dials and encoders

What the Stream Deck + dials do, what the user sets on them, and what Sidetone can
take from that for the three encoders of an Ajazz deck.

## What the Elgato app does

**The hardware and the unit of work.** The Stream Deck + has 8 LCD keys, 4 x 360°
encoders with a push function, and one LCD touch strip of 108 x 14 mm with a
resolution of 800 x 100 pixels
(https://help.elgato.com/hc/en-us/articles/10567379685901-Elgato-Stream-Deck-Technical-Specifications).
In the SDK a dial action is not the dial alone: dial plus the part of the strip
above it is together called an "Encoder", and that pair is what a plugin receives
events from and draws on
(https://docs.elgato.com/streamdeck/sdk/guides/dials).

**Four functions per dial.** Elgato names them Rotate, Press, Touch strip - Tap and
Touch strip - Long press (https://help.elgato.com/hc/en-us/articles/10715833118989-Elgato-Stream-Deck-Dials-Introduction).
Pressing the dial and tapping the strip "offer identical functionality" in the
default case, and a plugin may add a second meaning to a long press, for example
reset to the default value
(https://help.elgato.com/hc/en-us/articles/10567698991629-Elgato-Stream-Deck-Touch-Strip).

**How a dial gets an action.** The user opens the Dials tab, where only plugins that
support dials are listed, and drags an action onto a dial; the panel below then shows
the options of that one action, for example a Hotkey action with three hotkeys, one
for each direction and the press
(https://help.elgato.com/hc/en-us/articles/10715833118989-Elgato-Stream-Deck-Dials-Introduction).
The strip then shows what the dial controls.

**Several actions on one dial.** A Dial Stack holds "as many actions as you want" on
one dial, and the user cycles through them by pressing the dial; the stack is made by
right-clicking a dial and choosing Create Dial Stack, then dragging actions into it
(https://help.elgato.com/hc/en-us/articles/10843581380109-Elgato-Stream-Deck-Dial-Stacks).
Elgato's own product page describes the same gesture as "Push to cycle through dial
actions" (https://www.elgato.com/stream-deck-plus).

**For plugins that know only keys.** Since Stream Deck 6.8 there is Action Trigger:
three slots, clockwise, counter-clockwise and press, and each slot takes a normal key
action, so a key-only plugin still works on a dial. The chosen actions also appear on
the touch strip above the dial, and the trigger can be pinned so it stays on every
page (https://help.elgato.com/hc/en-us/articles/29655069662609-Elgato-Stream-Deck-Action-Trigger).

**What the strip shows.** A strip segment is a layout of 200 x 100 pixels with
built-in layouts for an icon, a value, an indicator, a gradient indicator and a double
indicator, each with placeholders that are updated while the dial turns
(https://docs.elgato.com/streamdeck/sdk/guides/dials). The user can customise three
layers: the dial action icon, the dial background and the whole strip background
(https://help.elgato.com/hc/en-us/articles/10567698991629-Elgato-Stream-Deck-Touch-Strip).

**Side effects users notice.** Swiping the strip changes pages, so a Stream Deck +
does not spend a key on page turning, and the strip can show a mute on tap and a reset
on tap-and-hold for a volume dial
(https://jonnyelwyn.co.uk/film-and-video-editing/using-the-stream-deck-for-video-editing-and-colour-grading).
A review also notes the strip mirrors part of the dials' function when a dial stack is
set up (https://www.tomshardware.com/reviews/elgato-stream-deck-review-more-than-just-buttons).

## Sources

- https://help.elgato.com/hc/en-us/articles/10715833118989-Elgato-Stream-Deck-Dials-Introduction
- https://help.elgato.com/hc/en-us/articles/10843581380109-Elgato-Stream-Deck-Dial-Stacks
- https://help.elgato.com/hc/en-us/articles/29655069662609-Elgato-Stream-Deck-Action-Trigger
- https://help.elgato.com/hc/en-us/articles/10567698991629-Elgato-Stream-Deck-Touch-Strip
- https://help.elgato.com/hc/en-us/articles/10567379685901-Elgato-Stream-Deck-Technical-Specifications
- https://docs.elgato.com/streamdeck/sdk/guides/dials
- https://www.elgato.com/stream-deck-plus
- https://www.tomshardware.com/reviews/elgato-stream-deck-review-more-than-just-buttons
- https://jonnyelwyn.co.uk/film-and-video-editing/using-the-stream-deck-for-video-editing-and-colour-grading

One point of difference: Elgato's dial article says a press and a strip tap give the
same result, while the strip article and the review describe a tap and a long press as
separate functions. Both are true per plugin, so a user cannot assume a dial has only
one meaning. The exact pixel size of a strip layout also differs between the SDK page
(200 x 100 per segment) and the device spec (800 x 100 for the whole strip), because a
Stream Deck + has four segments.

## What Sidetone can copy

**Say what each encoder does, in words.** Sidetone already prints a fallback line in
the encoder rows ("No sound: mutes the sounds volume"), but the drawing only shows
`① ② ③`. Elgato always shows the current meaning of a dial on the strip. Sidetone can
write that meaning under each encoder tile: `mute sounds`, `play slot 3`,
`mute master`, or the sound name when the encoder carries a sound. First-time benefit:
a user can see what a twist or press will do without pressing it. Smallest
implementation: one label per encoder tile, built from the state Sidetone already
sends, plus the number the encoder is pointed at ("slot 3") and the volume percentage.

**Give the press its own menu.** Today a press is either a sound or its fixed job. The
Action Trigger pattern from Elgato is exactly this: three slots for one control. A
small menu on the encoder press with "the sound on this encoder", "its normal job",
and, for the middle encoder, "play the pointed slot" would match what a user already
learned from the key menu, without any new hardware.

**A stack is already there, in a smaller form.** The middle encoder cycles the pointed
slot on a twist and plays it on a press, which is Elgato's Dial Stack gesture in a
single hardcoded form. Making that visible ("turn: choose · press: play") is cheap;
making it configurable is a real feature.

**Do not copy the strip.** A dial action and its strip segment are one unit, and the
value lives on the strip. A deck without a strip cannot show that, and Sidetone should
not pretend otherwise; the label under the tile is the honest version.

## Cost

Cheap: the per-encoder label and the press menu, because the encoder rows, the state
and the key menu already exist; both are local to the Deck page.
Expensive: a configurable dial stack or a value display that matches a touch strip,
because it needs a new per-encoder action list in `deck.json`, a break versus the
current one-value-per-encoder model, and a place to show the value on decks without a
screen.
