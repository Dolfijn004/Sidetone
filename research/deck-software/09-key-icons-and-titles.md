# Icons and titles

How Stream Deck decides what a key looks like, and how a user makes it their own.
## What the Elgato app does

**A key is a picture plus a title, and both belong to the key, not to the action.**
An action placed on a key draws its picture from the plugin manifest, and the plugin
can change it later. Elgato's display precedence is explicit: what the user set wins
over what the plugin set at runtime, which wins over the manifest default
(<https://docs.elgato.com/streamdeck/sdk/guides/keys>). So a user who sets a custom
icon overrides the plugin completely; `setImage` is then ignored, and a plugin that
still wants its own badge has to draw the picture itself
(<https://github.com/orgs/elgatosf/discussions/17>).

**The title sits on top of the image, at the top, middle or bottom.** Titles are not
a separate area: the app renders the text over the picture
(<https://docs.elgato.com/streamdeck/sdk/guides/keys>).

**Every key carries its own title parameters.** The app stores `fontFamily`,
`fontSize`, `fontStyle`, `fontUnderline`, `showTitle`, `titleAlignment` and
`titleColor` per key
(<https://docs.elgato.com/streamdeck/sdk/references/websocket/plugin>). The property
inspector shows these as dropdowns and a slider under the key, next to the icon
button. One plugin author found the values are cached per key: the manifest only
seeds a new placement, later manifest changes do not reach a key that already
exists, and there is no reset button
(<https://nick-liu.com/posts/streamdeck-sdk-quirks>).

**Hiding the title is a checkbox.** `showTitle` is a user setting, so an icon-only
key is a normal choice, not a hack.
**Fonts can also be set once for the whole app.** Stream Deck 6.2 added global font
settings under Preferences, Style: style, size, alignment and colour for titles.
Keys that already have their own font settings keep them
(<https://help.elgato.com/hc/en-us/articles/15583731519373-Elgato-Stream-Deck-Global-Font-Settings>).

**A user sets an icon in three ways.** Select the key, then use the arrow next to the
current icon: *Set from file*, *Create new icon* (the browser-based Elgato Key
Creator), or *Open Stream Deck Icon Library* for installed icon packs. A file can
also be dragged straight onto the key
(<https://help.elgato.com/hc/en-us/articles/360028237271-Elgato-Stream-Deck-Customizing-Key-Icons>).
Accepted formats are PNG, JPEG, GIF, BMP and WEBP, minimum 72 × 72 pixels, 1:1
preferred; larger images are scaled down and other ratios are letterboxed.

**Icon packs are a whole marketplace of key art:** `.streamDeckIconPack` files of
144 × 144 images, installed into the Icon Library from the Marketplace and usable
while the library stays open, so several keys are re-skinned in one pass
(<https://docs.elgato.com/stream-deck/icons/getting-started>). The guidance for
plugin authors is 72 × 72, or 144 × 144 for high DPI, SVG preferred and at most ten
image updates per second
(<https://docs.elgato.com/streamdeck/sdk/style-guide/plugin-guidelines>).

**Actions with two states can have two pictures**, on and off, each set on its own.

## Sources

- Elgato help, Customizing Key Icons: <https://help.elgato.com/hc/en-us/articles/360028237271-Elgato-Stream-Deck-Customizing-Key-Icons>
- Elgato help, Global Font Settings: <https://help.elgato.com/hc/en-us/articles/15583731519373-Elgato-Stream-Deck-Global-Font-Settings>
- Stream Deck SDK, Keys (titles, display precedence): <https://docs.elgato.com/streamdeck/sdk/guides/keys>
- Stream Deck SDK, Plugin protocol (`titleParameters`, `showTitle`): <https://docs.elgato.com/streamdeck/sdk/references/websocket/plugin>
- Stream Deck SDK, plugin guidelines (icon sizes): <https://docs.elgato.com/streamdeck/sdk/style-guide/plugin-guidelines>
- Plugin author on per-key title caching and firmware text layout: <https://nick-liu.com/posts/streamdeck-sdk-quirks>
- Discussion on `setImage` being ignored after a custom icon: <https://github.com/orgs/elgatosf/discussions/17>

## What Sidetone can copy

Sidetone draws every key itself: a colour from the sound, its emoji, its name in two
lines and a play bar. That is a good default, and it is also the gap: the look
belongs to the sound, and the user cannot touch it.

1. **A title the user can change, per key.** Copy Elgato's precedence: a user title
wins, the sound's name is the fallback. Smallest implementation: one `titles` map in
`deck.json`, keyed by page and slot, read by `drawKey` in place of `sound.name`, with
a text field in the key menu. Clear it and the name comes back.
2. **Show or hide the title per key.** The same map can hold an empty title meaning
"no title", so no second field is needed. An emoji-only key is what users want first.
3. **A picture per key from a file.** The strongest want for a first-time user and
the most work: a file picker, a copy of the image into the app's data folder, a
square crop, and the file name in the profile so it travels. Elgato does this with
*Set from file* and drag-and-drop; its 72 × 72 rule is the one to keep.

For a first-time user the order is clear: hide the title, then rename it, then pick
a picture. All three answer the same complaint, that a board of twenty similar
sounds looks alike.

## Cost

Titles and hiding them are cheap: one map in `deck.json`, one input in the existing
key menu, and a change to `drawKey`, which already wraps text.
A custom picture per key is expensive: file picker, image copy and crop, storage in
the profile, and the drawing path has to prefer it over the sound's own look.
