# The settings of one action

## What the Elgato app does

**One panel, opened by the key you select.** Clicking a key on the canvas opens the
property inspector, usually shortened to PI. The PI sits at the bottom of the Stream Deck
window, and since Stream Deck 5.3 the user can drag its top border to make it taller and
see more fields without scrolling. QLab's documentation for its own Stream Deck plugin
describes the same thing from the outside: "you'll see the properties of the key or dial
in the bottom part of the window, called the property inspector".

**The fields belong to the action, not to the key.** A "Website" action shows a URL, a
title and an icon. A Sound Effects action shows the file, the volume and the behaviour.
A plugin can show anything it wants, because the PI is an HTML page that the plugin ships
one per action (`PropertyInspectorPath` in the manifest), or one for the whole plugin as
a fallback. Elgato's own UI library, `sdpi-components`, exists so every plugin uses the
same checkboxes, sliders and layout.

**Every action has a title and an icon on top of its own fields.** By default the title
is blank. Under the title field a text icon opens the font settings, and the title can be
drawn at the top, the middle or the bottom of the key image. The image can be replaced by
a PNG, JPEG or animated GIF: Elgato recommends 72 x 72 pixels in the 2022 getting started
guide and 144 x 144 pixels on the Stream Deck + quick start page. Right-clicking the icon
in the PI opens "New Icon", which starts Elgato's Key Creator in the browser. An action
with two states (on and off) keeps a separate icon and title for each state, and a link
icon can tie both titles to one field. A plugin can take the title field away entirely by
setting `UserTitleEnabled` to false, so that only the plugin writes the title.

**What must be filled is marked.** QLab's guide notes that properties which must be set
before the action can work are marked with a small exclamation mark in a circle on the
right. Elgato's plugin guidelines ask for the same honesty: use a checkbox for a boolean,
a select or radio buttons for one choice, give validation feedback, and save the settings
automatically when they change. They also say outright: do not add a Save button.

**One action inside another shows its own panel.** When a Multi Action is selected, the PI
opens the Multi Action editor, and selecting a step inside it shows that step's own fields
underneath. Stream Deck 6.9 added a help button above the PI when a plugin names a
support URL.

**The short version of the shape:** key at the top, panel at the bottom, the panel says
which action the key has, then the handful of fields that action needs, then the title and
the icon that every action shares. One click on another key swaps the whole panel.

## Sources

- Elgato, Stream Deck 5.3 release notes, resizable property inspector: https://help.elgato.com/hc/en-us/articles/7268079716493-Elgato-Stream-Deck-5-3-Release-Notes
- Elgato, Getting started with Stream Deck 2.0 (PDF), click a key to open the PI: https://downloads.ctfassets.net/h50kqpe25yx1/zqbUcuwwyA4EpI02YyNdQ/6a62e015b6d3666705109ba38708f9c2/Getting_Started_Guide_Stream_Deck_2.0.pdf
- Elgato, Custom titles for actions, font settings and alignment: https://help.elgato.com/hc/en-us/articles/360027958532-Elgato-Stream-Deck-Custom-Titles-for-Actions
- Elgato, Stream Deck + quick start, right-click the icon, 144 x 144 pixels: https://help.elgato.com/hc/en-us/articles/10632981433613-Elgato-Stream-Deck-Quick-Start-Guide
- Elgato, plugin guidelines for property inspectors (validate, save on change, no Save button): https://docs.elgato.com/guidelines/stream-deck/plugins
- Elgato, Stream Deck SDK, property inspectors are HTML pages per action: https://docs.elgato.com/streamdeck/sdk/guides/ui
- Elgato, manifest, `PropertyInspectorPath` and `UserTitleEnabled`: https://docs.elgato.com/streamdeck/sdk/references/manifest
- QLab 5 documentation, the panel at the bottom, the exclamation mark: https://qlab.app/docs/v5/networking/stream-deck
- Elgato, how to use Multi Actions, each step has its own settings: https://www.elgato.com/us/en/explorer/products/stream-deck/how-to-use-multi-actions

## What Sidetone can copy

Sidetone already shows the right thing in the right place: the key menu that opens beside
the key is the settings panel for that key, it saves on the first click, and it has no
Save button. Three small things from Elgato are worth adding.

1. **Say what is missing on a key.** Elgato marks a required property with a small
   warning. Sidetone can do the same with one line in the menu: when a key points at a
   sound that is no longer in the library, the menu opens with a clear line at the top,
   "this key plays a sound that is gone", and the Empty line marked. First-time user gain:
   a silent key explains itself instead of looking broken. Implementation: one check in
   the menu input and one hint line, no new state.
2. **One permanent settings row for the selected key.** After a pick, the card under the
   drawing keeps a short row: "Key 15 · Page on" with a Change and a Clear button. Elgato's
   lesson is that the panel belongs to the key you last touched and stays there. Sidetone
   shows it in a menu that closes; a row keeps it visible while the user looks at the
   board. Implementation: one small row in the existing card, using the value the undo
   already keeps.
3. **A help line in the same place every time.** Elgato puts a support link directly above
   the PI and its guidelines ask for setup help. Sidetone's menu foot is already that
   place; it only needs to change with the group, for example "a sound plays while the key
   is held" under Sounds and "Back closes a folder first" under Navigation. Implementation:
   one short string per group in the menu model.

Not worth copying: the title font picker, per-state icons and GIF icons. Sidetone draws
every key from the sound's emoji, name and colour, so a font picker would fight the drawing.

## Cost

Cheap: the missing-sound warning, the permanent settings row and the per-group help line
are one state check, one small row and a few strings, with no change to `deck.json` or the
profile.
Expensive: real per-key settings such as a label override or "play while held" need a new
per-key settings store in `deck.json` and in the profile, plus the deck layer and the
drawing to read it, so that is a separate piece of work.
