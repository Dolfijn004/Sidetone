# Sidetone theming and design tokens

This is the developer reference for colours and fonts in Sidetone's app CSS
(`src/styles.css`). It fixes the token rule, the Default token block and the
steps for adding a colour or font.

Step 1 puts every colour and font behind tokens without changing the visible
Default theme. Step 2 adds the built-in Light theme, the first appearance
choice in Settings (now moved to the Themes panel), and the reset routes before
custom themes. Step 3 adds the version 1 `.sbtheme` theme file format and the
main-process theme service. Step 4 adds custom theme cards in the old Settings
appearance section (now the Themes panel) and the small IPC/preload surface
that lists, reads, chooses and falls back for custom themes. Step 5 adds the
accent picker there (now in the Themes panel): choosing an accent edits a saved
copy of the active theme and derives matching readable accent tokens. Step 6
adds importing, exporting and deleting custom themes there (now in the Themes
panel), with the rules in a separate management layer and a scrollable theme
list. Step 7
carries custom themes, accent copies and the active theme in private profiles
and automatic backups, restores them with rollback, and keeps old profiles and
backups working. Step 8 adds ten extra built-in themes next to Dark and Light
(twelve in total), all read-only but selectable and exportable from one
extensible list in `src/shared/themes.ts`. Step 9 adds the theme editor in the
old Settings appearance section for the 16 core colours with live preview, base
reset, built-in copies, custom in-place edits, English contrast warnings and
snapshot rollback on cancel (Step 17 later replaces it with the full-page
editor in the Themes panel). Step 10 moves full theme management into a
dedicated `Themes` panel in the sidebar, built like the extension panels: the
full theme list, selected-card actions, import, export, delete and `Edit theme`
with the editor.
Step 11 adds a Custom CSS block to the Themes panel: colour-only
snippets stored as loose `<name>.css` files in `userData/themes`, tied to one
theme, with English validation errors, an unsaved-changes prompt and cleanup
when a snippet or custom theme is deleted. Step 12 adds theme format version 2:
version 2 custom themes can be folders `userData/themes/<id>/theme.json` plus an
optional `theme.css` with the same colour-only rules, while version 1 loose
`.sbtheme` files stay unchanged. Folder themes load with `.bak` fallback,
export as portable version 2 `.sbtheme` files with a `css` field and import
again; profiles and backups carry both folders and loose files. Editor previews
and payloads include `theme.css` after the theme colours and before loose
custom CSS snippets. Step 13 adds optional own colours per pad and per
collection through local `--pad-accent` variables that fall back to
`var(--accent)`, readable pad text colours checked with the existing theme
contrast formula, colour pickers in the pad and collection menus, and theme
card swatches that include `theme.css` overrides. Step 14 makes the accent
picker follow the enabled custom CSS snippet on the active theme, with the same
lock as `theme.css`, and adds an on/off toggle per snippet whose state is kept
in the snippet header and travels in profiles, backups and safety copies.
Step 15 removes the redundant theme block from the old Settings appearance
section and moves the accent picker into the Themes panel. It briefly leaves
one compact row in Settings with the active theme name and an `Open Themes
panel` button. Step 16 rebuilds the page to the approved two-tab mockup: fixed
`Themes` and `Custom CSS` tabs, search, Import, New theme, a one-screen
five-column theme grid, selected-card actions (Edit theme, Export, Duplicate,
Delete), the snippet list with on/off toggles, New snippet and the Colour
tokens (71) dialog. Step 16 also removes that last appearance row, so Settings
has no theme controls at all. Step 17 replaces the modal
editor with the full-page colour editor from screen-T2: all 71 colour tokens in
seven collapsible groups, search by token name and hex value, accent swatches,
per-colour Reset, Reset all colours with confirmation, live preview and the same
Save/Cancel snapshot rollback, with the Themes page hidden while editing.
Step 18 merges export and import into one complete `.sbtheme` file: one version 2
file carries the colours, `theme.css`, and every CSS snippet with its name,
content and `Use my CSS` (enabled) state. Import asks `Replace existing theme`
or `Add as a copy` only when a custom theme has the same name or source id,
imports a new name directly, keeps the whole theme and snippet update atomic,
and still reads older version 1 or version 2 files without snippets.
Step 20 adds per-element CSS rules in the same CSS box as the colour tokens:
a snippet can hold `:root { ... }` colour rules next to `.<element> { ... }`
rules for one of the 13 fixed UI elements (`THEME_ELEMENTS` in
`src/shared/theme-css.ts`). Element rules may use only the fixed safe
properties in `THEME_ELEMENT_PROPERTIES`; any other selector, combinator,
at-rule or unsafe property is rejected. Old snippets and `.sbtheme` files that
use the optional `element` field still load: their declarations-only CSS is
converted to the matching `.<element>` rule on read, and saved back in the new
syntax without the field. Only one snippet per theme is active. Version 2 is
still the current theme format; the app version stays 1.5.0.
Step 19 adds theme polish: search matches theme names only; per-colour Reset and
Reset all restore a built-in's own values or a custom theme's built-in base
values; export starts in Downloads; only one custom CSS snippet can be active
per theme (older profiles, imports and exports normalise to one enabled while
keeping every snippet's CSS text); CSS editor Tab aligns and indents blocks,
Shift+Tab outdents, and Backspace removes one indent unit; Ctrl+F opens a find bar with match highlight, count and
next/previous; the Edit theme page shows an override notice while an active
snippet changes the colours; the accent picker previews live while it is open
and still commits only on `change`; and theme card swatches include the active
snippet's colours.

## Safe mode

Safe mode is session-only. `--safe-mode`, the tray item `Start in safe mode` /
`Restart in safe mode`, or holding Escape while Sidetone starts opens the app
with built-in Dark and skips all custom themes, `theme.css` and custom CSS
snippets. The saved theme id, themes, snippets and settings stay byte-for-byte
unchanged on disk; theme and CSS controls, profile restore and theme IPC writes
are blocked for the session, and the tray `Reset appearance` item is disabled.
The banner shows `Safe mode is on. Your theme and custom CSS are skipped this
session.` with a `Restart normally` button that relaunches without safe mode
and clears the session-only flags. A normal restart brings back the saved theme,
its `theme.css` and its snippets. `--disable-theme-css` keeps the selected theme
and only skips `theme.css` and custom CSS snippets for that session: the Custom
CSS controls and CSS writes are blocked, and accent locks, card swatches,
effective previews and active payloads returned by theme IPC ignore the skipped
CSS. The `--reset-theme` start option is also skipped in safe mode.

## Fixed token rule

1. Every colour and font family in `src/styles.css` comes from a token defined
   in the single `:root` block at the top of that file. That block is the
   Default theme (dark).
2. No loose colour values outside `:root`. Hex values, `rgb()`, `rgba()`,
   `hsl()`, `hsla()`, other colour functions and CSS named colours are not
   allowed in component rules. Use a token or derive a colour from tokens.
3. Alpha variants use `color-mix(in srgb, var(--token) N%, transparent)`.
   Never write a literal `rgba(...)` for an alpha colour outside `:root`.
   Use `--on-accent` for text and icons on accent, and `--shadow-tint` as the
   base black for shadows and transparent backdrops.
4. Tokens are set on `document.documentElement` (`:root`). A theme changes
   token values, not component rules. Component rules only consume tokens and
   token derivations.
5. Fonts use `--font-ui`, `--font-mono` and `--font-emoji`. `font-family:
   inherit` stays allowed. No literal font stack belongs outside `:root`.
6. Fixed pieces stay outside this token rule:
   - The real deck drawing in `src/deck.ts` keeps its fixed colours (the nav,
     folder and off accents plus the hardware plates), so the device output
     does not change with the app theme.
   - The colour per sound and per collection is an optional local
     `--pad-accent` variable set in the pad or tab style, falling back to
     `var(--accent)` in `src/styles.css`. It never sets `--accent` itself and
     never adds per-pad themes or custom CSS. `src/shared/pad-color.ts` also
     sets readable local `--pad-ink` and `--pad-muted` values for the pad
     background tint.
   - Cover and photo pixels are not tokens. The cover fade and backdrop tokens
     style only the UI layer above them.
7. `tests/style-tokens.test.mjs` enforces this document: it rejects loose
   colour values and literal font stacks outside `:root`, checks that every
   CSS variable resolves and confirms that every Default token is listed
   below. Run `node --test tests/style-tokens.test.mjs` or `npm test`.

### Adding a colour or font

- Use an existing token first. Base tokens cover the main palette; semantic
  tokens cover a specific meaning; `--on-accent`, `--shadow-tint` and
  `color-mix()` cover text on accent, black overlays and alpha variants.
- If no token fits, add a token to the Default `:root` block with a clear
  semantic name and the Default value, add it to the matching table below, and
  use it in the CSS. Do not put a literal colour in a component rule.
- Run the token tests and compare the Default theme visually after a token
  change.

## Default tokens

The Default `:root` block has 74 tokens: 35 colour tokens that were already in
the app (16 core and 19 deck), 36 semantic colour tokens added in Step 1/2 and
3 font tokens.

### Core palette

| Token | Default value | Use |
| --- | --- | --- |
| `--bg` | `#0b0d12` | App background |
| `--sidebar` | `#10131b` | Sidebar background |
| `--surface` | `#171b25` | Cards, panels and inputs |
| `--surface-2` | `#1e2330` | Raised surface inside cards |
| `--surface-3` | `#2a3142` | Highest surface and dividers |
| `--text` | `#e9edf6` | Main text |
| `--muted` | `#8d97ab` | Muted text |
| `--line` | `#262c3a` | Borders and separators |
| `--accent` | `#6f4bf0` | Main accent |
| `--accent-soft` | `#262047` | Soft accent background |
| `--accent-text` | `#b3a5ff` | Accent text on dark surfaces |
| `--danger` | `#ff6b81` | Danger and destructive actions |
| `--danger-soft` | `#2a1620` | Soft danger background |
| `--ok` | `#3ddc97` | OK and success status |
| `--ok-soft` | `#14281f` | Soft OK background |
| `--warn` | `#ffc453` | Warning status |

### Deck palette

| Token | Default value | Use |
| --- | --- | --- |
| `--deck-nav` | `#7c5cff` | Deck navigation accent |
| `--deck-folder` | `#fbbf24` | Deck folder accent |
| `--deck-play` | `#2ee6a8` | Deck playing accent |
| `--deck-mat` | `#0a0c11` | Deck mat |
| `--deck-board` | `#0b0d12` | Deck board |
| `--deck-board-top` | `#13161f` | Deck board top |
| `--deck-key` | `#10131a` | Deck key base |
| `--deck-key-top` | `#171b25` | Deck key top |
| `--deck-panel` | `#12151d` | Deck panel |
| `--deck-panel-edge` | `#262c3a` | Deck panel edge |
| `--deck-rim` | `rgba(255, 255, 255, 0.09)` | Deck rim |
| `--deck-hairline` | `rgba(255, 255, 255, 0.2)` | Deck hairline |
| `--deck-ink` | `#ffffff` | Deck ink |
| `--deck-ink-soft` | `#e9e4ff` | Soft deck ink |
| `--deck-on-folder` | `#1c1405` | Text on a folder key |
| `--deck-hint` | `#7d88a0` | Deck hint text |
| `--deck-focus` | `#a78bfa` | Deck focus |
| `--deck-danger` | `#ff9a9a` | Deck danger |
| `--deck-menu-hover` | `rgba(111, 75, 240, 0.18)` | Deck menu hover |

### Semantic colours

| Token | Default value | Use |
| --- | --- | --- |
| `--surface-raised` | `#1c2231` | Toast background |
| `--surface-hover` | `#232838` | Hovered rows and dialog choices |
| `--surface-emoji` | `#241b30` | Emoji picker tile background |
| `--surface-keycap` | `#0e1118` | Keyboard shortcut keycap |
| `--surface-pad-end` | `#141823` | Lower end of the pad gradient |
| `--surface-meter` | `#0b0e14` | Audio meter track |
| `--surface-window` | `#0d0f14` | Extension panel frame |
| `--text-soft` | `#c2cbdd` | Body and helper text |
| `--text-dim` | `#77839a` | Hints and secondary labels |
| `--text-faint` | `#6f7c94` | Status bar, placeholders and small meta text |
| `--text-quiet` | `#9aa6bd` | Link meta and quiet status text |
| `--text-bright` | `#dfe6f5` | Keycap labels and bright body text |
| `--text-icon` | `#cfd7e8` | Icon buttons |
| `--on-accent` | `#ffffff` | Text and icons on accent; selected ticks |
| `--shadow-tint` | `#000000` | Black base for shadows and backdrops |
| `--icon-hover` | `#ffffff` | Icon button hover icon |
| `--accent-hover` | `#8060ff` | Primary button hover |
| `--accent-text-bright` | `#d9d0ff` | Active accent text, toast action and inline code |
| `--focus-ring` | `#a78bfa` | Keyboard focus ring and drop indicator |
| `--danger-strong` | `#ff9a9a` | Destructive item in a context menu |
| `--danger-text` | `#ffb3bd` | Main danger text |
| `--danger-text-muted` | `#ffb0b0` | Danger status and meta text |
| `--danger-text-soft` | `#ffc0c7` | Danger text in a profile warning |
| `--danger-text-bright` | `#ffc0ca` | Record button and armed danger text |
| `--danger-text-light` | `#ffd0d7` | Extension data question text |
| `--warn-text` | `#ffd888` | Warning text and recording label |
| `--warn-text-soft` | `#e8d3a4` | Warning body text in a profile warning |
| `--favorite` | `#ffd45e` | Favorite star |
| `--favorite-glow` | `#ffce4d` | Base for favorite border and background mixes |
| `--scrollbar-thumb` | `#333c50` | Thin scrollbar thumb |
| `--scrollbar-thumb-hover` | `#46516a` | Thin scrollbar thumb hover |
| `--cover-fade` | `#07090e` | Base for the dark fade on cover cards |
| `--cover-art-bg` | `#080a10` | Cover art backing and image shadow |
| `--drop-backdrop` | `#080a0f` | Drag-and-drop overlay |
| `--dialog-backdrop` | `#05070b` | Modal dialog backdrop |
| `--ambient-glow` | `rgba(39, 31, 83, 0.3)` | Ambient glow behind the main view |

### Fonts

| Token | Default value | Use |
| --- | --- | --- |
| `--font-ui` | `"Segoe UI", Inter, system-ui, -apple-system, sans-serif` | Interface text (root default) |
| `--font-mono` | `ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace` | Fixed-width text and code |
| `--font-emoji` | `"Segoe UI Emoji", "Apple Color Emoji", sans-serif` | Emoji glyphs |

## Built-in themes

The Themes panel offers twelve fixed built-in themes: Dark (Default), Light and
ten extra themes. The choice is stored as `settings.themeId` and never follows
the operating system theme. Every built-in id below is reserved; custom user
themes start with `user-` and sit in the `Your themes` group above the
`Built-in` group. With no custom themes, `Your themes` shows its empty line
above the built-in cards.

| Id | Name | Base | Description |
| --- | --- | --- | --- |
| `dark` | Dark | dark | The default dark look. |
| `light` | Light | light | Light surfaces with dark text. |
| `midnight` | Midnight | dark | Calm dark blue for late-night work. |
| `graphite` | Graphite | dark | Neutral dark grey without distracting colours. |
| `forest` | Forest | dark | Calm deep green with soft green accents. |
| `amber` | Amber | dark | Warm dark brown with amber accents. |
| `ember` | Ember | dark | Warm dark red with a subdued glow. |
| `lagoon` | Lagoon | dark | Colourful dark turquoise with bright accents. |
| `aurora` | Aurora | dark | Colourful purple with green and violet accents. |
| `rosewood` | Rosewood | dark | Warm dark plum with soft rose accents. |
| `paper` | Paper | light | Light warm paper with dark text and brown accents. |
| `sky` | Sky | light | Light cool blue with bright blue accents. |

All twelve have the same 74 tokens as Dark and Light (71 colour tokens and 3
font tokens). They are read-only: they can be chosen, used as the source of an
accent copy, edited into a custom copy and exported as complete version 2
`.sbtheme` files, but they cannot be deleted. A built-in export contains all
71 colour tokens and never the font tokens.
`electron/theme-service.ts` and `electron/theme-management.ts` protect every
built-in id through `resolveThemeId`, and `src/shared/theme-format.ts` accepts
any built-in id in `accentFrom.themeId`.

### Adding a built-in theme

The built-in set lives in one place: `src/shared/themes.ts`. Dark and Light
keep their explicit definitions; the other ten come from
`EXTRA_THEME_SPECS`, a list of core palettes, and `buildExtraTheme` derives the
remaining semantic, deck and accent tokens from each core palette so every
theme has the full token set. The UI, IPC and theme service read `THEMES` and
`resolveThemeId`, so no UI code needs a new case for another built-in theme.

1. Add the new id to the `ThemeId` union at the top of `src/shared/themes.ts`.
2. Add one object to `EXTRA_THEME_SPECS` with a unique `id`, a clear `name`, a
   short English `description`, `base: 'dark'` or `'light'`, and a complete 16
   token `core` palette (`--bg` through `--warn`).
3. Run `npm run typecheck && npm test`. `tests/themes.test.mjs` checks the full
   token set, unique ids and names, text contrast (4.5:1), border/focus
   contrast (3:1) and light `--line` contrast (3:1);
   `tests/theme-accent.test.mjs` also derives accent copies for every built-in
   theme. Do not add a palette that fails these checks.
4. View the new theme in the dev app in the Themes panel, at normal size and
   at 125% scaling, before committing.

Those two edits (the `ThemeId` union and one `EXTRA_THEME_SPECS` entry) are
the only code changes needed for a regular core palette; the UI, IPC, theme
service, export and delete protection all derive from `THEMES` and
`resolveThemeId`.

The active theme is written to a generated `<style id="sidetone-theme-tokens">`
layer on `:root`. The generated layer sets the same tokens as the Default block
and `color-scheme` (`dark` or `light`, or the custom theme's `base`). Preload
reads the active theme from the main process synchronously, and
`src/theme-boot.js` (a blocking script after `styles.css` in `<head>`) writes
that layer before the first paint. For a custom theme, main resolves its full
tokens and sends the same `{ id, css }` payload. A version 2 folder theme's
validated `theme.css` is appended after the generated token block; the loose
custom CSS snippet layer stays after that, and an unknown or missing theme still
falls back to Default (dark) last. The main process also sets the
window background to the active theme `--bg`; custom `rgb()`/`rgba()` and
`#rrggbbaa` values are converted to a plain hex colour for Electron.

An unknown, broken or disappeared `themeId` falls back to Default (dark), logs a
`[theme]` message, and lets the app start. A missing `themeId` from an older
library starts on Default without a warning. Main validates a `user-...` id
against the theme service when it loads the library, inspects or restores a
profile, patches settings or handles a last-chance `flushSync`; a valid loaded
custom id stays selected, and an absent one falls back with a log line. The
startup fallback is saved once to `library.json`, so the stale id does not log
on every start.

### Light theme values

Light uses the same 74 tokens as Default. Core values:

| Token | Light value |
| --- | --- |
| `--bg` | #f3f5fa |
| `--sidebar` | #eaeef6 |
| `--surface` | #ffffff |
| `--surface-2` | #f1f4fa |
| `--surface-3` | #e0e5f0 |
| `--text` | #141824 |
| `--muted` | #556074 |
| `--line` | #778297 |
| `--accent` | #5b3bd6 |
| `--accent-soft` | #ebe5ff |
| `--accent-text` | #4f30c7 |
| `--danger` | #b42339 |
| `--danger-soft` | #fdecef |
| `--ok` | #0f7045 |
| `--ok-soft` | #e3f5ec |
| `--warn` | #8a5200 |

| Deck token | Light value |
| --- | --- |
| `--deck-nav` | #3f22b0 |
| `--deck-folder` | #8a5200 |
| `--deck-play` | #0f7045 |
| `--deck-mat` | #edf0f7 |
| `--deck-board` | #ffffff |
| `--deck-board-top` | #f8fafe |
| `--deck-key` | #eef1f7 |
| `--deck-key-top` | #ffffff |
| `--deck-panel` | #f7f9fd |
| `--deck-panel-edge` | #778297 |
| `--deck-rim` | rgba(20, 24, 36, 0.14) |
| `--deck-hairline` | rgba(20, 24, 36, 0.28) |
| `--deck-ink` | #141824 |
| `--deck-ink-soft` | #2e3648 |
| `--deck-on-folder` | #ffffff |
| `--deck-hint` | #556074 |
| `--deck-focus` | #5b3bd6 |
| `--deck-danger` | #a51e35 |
| `--deck-menu-hover` | rgba(91, 59, 214, 0.12) |

Light also sets all 19 `deck-*` tokens for the on-screen deck page. The real
deck drawing in `src/deck.ts` keeps its fixed hardware colours. Font tokens are
unchanged.

| Token | Light value |
| --- | --- |
| `--surface-raised` | #ffffff |
| `--surface-hover` | #e8ecf5 |
| `--surface-emoji` | #f1e9ff |
| `--surface-keycap` | #e7ebf4 |
| `--surface-pad-end` | #eef1f8 |
| `--surface-meter` | #dfe4ef |
| `--surface-window` | #f3f5fa |
| `--text-soft` | #2e3648 |
| `--text-dim` | #4c586d |
| `--text-faint` | #566176 |
| `--text-quiet` | #3c475b |
| `--text-bright` | #182033 |
| `--text-icon` | #2d374b |
| `--on-accent` | #ffffff |
| `--shadow-tint` | #000000 |
| `--icon-hover` | #141824 |
| `--accent-hover` | #4d2fc4 |
| `--accent-text-bright` | #3f22b3 |
| `--focus-ring` | #5b3bd6 |
| `--danger-strong` | #96182c |
| `--danger-text` | #a51e35 |
| `--danger-text-muted` | #a12538 |
| `--danger-text-soft` | #8f1b30 |
| `--danger-text-bright` | #9c1c32 |
| `--danger-text-light` | #7e1828 |
| `--warn-text` | #7a4a00 |
| `--warn-text-soft` | #6b4a12 |
| `--favorite` | #8f5a00 |
| `--favorite-glow` | #c98600 |
| `--scrollbar-thumb` | #778297 |
| `--scrollbar-thumb-hover` | #5f6a80 |
| `--cover-fade` | #f7f9fd |
| `--cover-art-bg` | #ffffff |
| `--drop-backdrop` | #eef1f8 |
| `--dialog-backdrop` | #1a2030 |
| `--ambient-glow` | rgba(91, 59, 214, 0.12) |

### Contrast

`tests/themes.test.mjs` checks every built-in theme (Dark, Light and the ten
extra themes): normal text is at least 4.5:1 against its surface, and the focus
ring and deck focus outline are at least 3:1 against the surfaces where the
plan requires them. Every light-base theme's `--line` is also at least 3:1
against the main surfaces. The fixed deck drawing in `src/deck.ts` stays
unchanged. `--on-accent` is checked against `--accent` for every built-in
theme, and for Light and the ten extra themes also against `--accent-hover`
and `--deck-nav`. Dark's existing hover token from before Step 8 is unchanged
and is not part of that extra check.

`tests/theme-accent.test.mjs` checks the same text and focus contrast rules on
derived accent copies for every built-in theme and a range of normal, very
light and very dark accents. The accent picker never writes a loose colour into
CSS: it updates tokens only.

### Reset routes

Two routes return the appearance to Default (Dark) without using the Themes
panel:

- **Reset appearance** in the system tray menu.
- The start option `--reset-theme`, which resets the saved theme and starts the
  app. If the app is already running, the second launch sends the same reset to
  the running window.

The main process writes the Default theme to `library.json`, logs a `[theme]`
line, updates the tray menu and tells the renderer through `settings:changed`.
Both routes are skipped while safe mode is active (the tray item is disabled).
Choosing a card in the Themes panel saves through `themes:setActive`. Both reset
routes also return a custom theme selection to Default. A full profile restore
re-applies the restored theme immediately. If the colour editor is open when a
reset arrives, the editor closes without rolling the old theme back, so a later
save or rollback cannot write the old theme over the reset.

## Custom themes in the app

The Themes tab shows the `Your themes` group (loaded custom themes sorted by
name) above the `Built-in` group (the twelve built-ins). One card component
draws the list from one `themeSummaries` list and one active selection: name, a
preview (`themePreviewSide`, `themePreviewMain`, `themePreviewBar`,
`themePreviewDot`), a `Built-in` or `Custom` line and effective swatches from
`--bg`, `--surface`, `--accent`, `--ok` and `--text`. Each card is a
`role="radio"` button with `aria-checked` inside a `role="radiogroup"` group;
the active card has `.active` and a check mark, and arrow keys, Home and End
move through the visible cards. Choosing a card applies the theme at once, saves it
and redraws the list; the selected footer names the active theme.

The main-process resolver is `electron/theme-selection.ts`; the IPC handlers
live in `electron/ipc-themes.ts` and follow the small existing invoke pattern.
The preload API exposes them in `electron/preload.ts`:

| Channel | Preload API | Result |
| --- | --- | --- |
| `themes:list` | `listThemes()` | Built-in and custom cards with `id`, `name`, `description`, `base`, `source` and effective `swatches` (including `theme.css` and the active snippet); no full token set. Safe mode returns only built-ins; with CSS skipped swatches omit CSS. |
| `themes:getActive` | `getActiveTheme()` | The resolved `{ id, css }` for the active selection, including fallback; skips `theme.css` while CSS is disabled for the session. |
| `themes:setActive` | `setActiveTheme(themeId)` | Validates the id, saves `settings.themeId` through `persist(false)`, updates the window background and returns the resolved `{ id, css }`. Blocked in safe mode. |
| `themes:getAccent` | `getThemeAccent(previewCss?)` | Accent picker state for the active theme: `themeId`, `themeName`, `accent`, `accentHex`, `originalAccent`, `originalAccentHex`, `sourceName`, `canReset` and `accentLocked` (plus `accentLockSource` when an enabled custom CSS snippet holds the lock, and optional `contrastWarning` when effective text on the accent is below 2:1; built-in designed colours never warn unless edited or overridden by CSS). Optional `previewCss` passes a draft snippet for live preview. |
| `themes:setAccent` | `setThemeAccent(accent)` | Validates an opaque `#rrggbb` accent, updates the active accent copy or creates a named copy first, saves it through the theme service, selects it through `persist(false)`, updates the window background and returns the resolved `{ id, css }`. |
| `themes:resetAccent` | `resetThemeAccent()` | Restores the original accent tokens of the source theme in the active copy and returns the resolved `{ id, css }`. |
| `themes:import` | `importTheme(resolution?)` | Opens a `.sbtheme` picker, validates and imports the file (or finishes a pending conflict with `'replace'` or `'copy'`) and returns `{ id, name, description, base, snippetCount, resolution }`; `null` when cancelled. A name or source-id clash returns `{ conflict }` and keeps the path pending. Invalid files and limits fail with clear English messages; blocked in safe mode. |
| `themes:importCancel` | `cancelThemeImport()` | Clears a pending conflicted import path so an old choice cannot be applied later. |
| `themes:export` | `exportTheme(themeId)` | Opens a save dialog starting in Downloads with `<name>.sbtheme` and writes one complete version 2 `.sbtheme` file with colours, optional `theme.css`, source `id` and all snippets of that theme; returns `{ path, id, name }` or `null` when cancelled. Exporting does not change the active theme; blocked in safe mode. |
| `themes:delete` | `deleteTheme(themeId)` | Deletes a custom theme after the UI confirmation and returns `{ deletedId, deletedName, fellBack, activeId, active }`. Built-ins are protected; an active deleted theme falls back to Dark and saves that choice. Blocked in safe mode. |
| `themes:duplicate` | `duplicateTheme(themeId, name?)` | Copies a built-in or custom theme into a new active custom theme with a unique name (default `<Name> copy`), saves the selection and returns `{ id, name, description, base, active }`. Used by Duplicate and New theme. Blocked in safe mode. |
| `themes:getEditor` | `getThemeEditor(themeId)` | Returns the editor data for a built-in or custom theme: source, name, description, base and base name, copy name, `values` and dark/light `baseValues` for all 71 colour tokens (hex with alpha for translucent colours), raw stored `overrides` and optional `themeCss`. Blocked in safe mode. |
| `themes:saveEditor` | `saveThemeEditor(request)` | Saves editor changes through the theme service queue and atomic write; creates a unique `user-...` copy for a built-in or edits a custom theme in place, then returns `{ id, name, description, created, active }`. Blocked in safe mode. |
| `themes:cssList` | `listThemeCss(themeId)` | Lists the loose `.css` snippets for one theme with their display names, on/off state (`enabled`) and the active file. Returns an empty list while CSS is skipped (`--disable-theme-css` or safe mode). |
| `themes:cssLoad` | `loadThemeCss(themeId, file)` | Reads, validates and returns one snippet (`{ file, name, themeId, enabled, css }`), also when it is off. Invalid CSS is rejected with an English message. Old `element` headers are returned as the matching `.<element>` rule. |
| `themes:cssSave` | `saveThemeCss(request)` | Validates and atomically writes one CSS box (mixed `:root` and `.<element>` rules) for an existing snippet (keeping its stored name and on/off state) or a new `<name>.css` snippet (on by default, or created with `enabled: false`); a legacy `element` request field still wraps declarations in that selector; returns `{ file, name, themeId, enabled, css }`. |
| `themes:cssRename` | `renameThemeCss(request)` | Changes a snippet's display name, writes the new `<slug>.css` file, removes the old one and keeps the on/off state and CSS. |
| `themes:cssSetEnabled` | `setThemeCssEnabled(request)` | Turns one snippet on or off in its metadata header without changing its CSS text; returns `{ file, name, themeId, enabled, css }`. |
| `themes:cssDelete` | `deleteThemeCss(request)` | Removes one snippet file and returns `{ deletedFile, activeFile }`. |
| `theme:initial` | `initialTheme` (sync at preload) | The same `{ id, css }` payload for the blocking boot script. |

The theme service starts before `loadLibrary()`, so loaded custom ids stay valid
at startup and in profile restores, `library:patchSettings` and `flushSync`. It
stays reachable while the window flushes on quit; only `will-quit` clears the
reference, so a graceful quit keeps the saved custom theme. A custom theme id
that is unknown or has disappeared resolves to Default (dark) with a `[theme]
unknown theme id ... in settings; using Default (dark)` log line, both on
reading the active theme and when choosing it. `themes:setActive` saves before
it updates the window and rolls the in-memory choice back when the write fails.
The app keeps starting and the renderer shows Dark as the selected card.
Import, export, duplicate, delete, the accent picker and the theme editor are
available from the Themes page. Settings holds no theme controls at all;
Window & startup, Shortcuts and About stay below its other sections.
Pads and collections can also carry optional own colours (Step 13).

## Accent picker and accent copies

An accent belongs to a theme, so the accent picker card in the Themes panel
never edits a built-in theme or an imported custom theme in place. Choosing an
accent while an original theme is active creates a copy with a `user-...` id,
the original's tokens and a unique name such as `Midnight custom` (or
`Midnight custom 2` when that name is already used). The copy stores
`accentFrom: { themeId, accent }` so it knows its source theme and the original
accent. Choosing another accent while the copy is active updates that same
copy. Every built-in theme and the original custom theme keep their tokens and
files. Card clicks and accent saves are mutually exclusive in the renderer, so
a card click during an accent save and an accent change during a card switch
  are ignored instead of interleaving.

While `--disable-theme-css` is active, `theme.css` and snippets are skipped, so
neither changes the shown accent nor locks the picker, and a new accent copy
does not copy skipped `theme.css`.

`electron/ipc-themes.ts` handles `themes:setAccent` and `themes:resetAccent`
through one action queue. `src/shared/theme-accent.ts` derives all accent
tokens from the chosen colour and the copy's surfaces:

- `--accent` is the chosen opaque `#rrggbb` colour.
- `--on-accent` becomes white or black automatically, whichever contrasts more
  with the accent (at least 4.5:1 on the accent and its hover colour).
- `--accent-soft`, `--accent-text`, `--accent-text-bright` and `--accent-hover`
  are derived so text stays at least 4.5:1 on `--bg`, `--sidebar`, `--surface`,
  `--surface-2`, `--surface-3` and the soft accent background.
- `--focus-ring`, `--deck-focus`, `--deck-nav` and `--deck-menu-hover` follow
  the accent; the focus rings stay at least 3:1 on the surfaces where the plan
  requires it, and deck navigation text stays readable with `--on-accent`.

A translucent or invalid accent is rejected with a clear message, and a theme
whose surfaces cannot carry readable accent text is rejected before anything
is written. If saving the new theme selection fails, the previous selection
stays active and a newly created copy is removed. The reset button writes the
source theme's own accent tokens back into the copy; if the source custom theme
was deleted, the stored `accentFrom.accent` is derived again on the copy's own
tokens. The copy remains selected and named; choosing the original card returns
to the original theme.

A version 2 folder theme's `theme.css` applies after the theme tokens, and an
enabled loose custom CSS snippet applies after both. The accent picker, window
background, theme card swatches and editor contrast warning therefore use the
effective tokens from `src/shared/theme-effective.ts` (`theme.json` tokens
overlaid with validated `theme.css` declarations, then the active enabled
snippet's declarations, with resolved `var()` references). When `theme.css` or
the enabled snippet overrides `--accent` or one of the accent-derived tokens,
the accent picker shows that effective accent and locks the controls with an
English hint, using the snippet-specific hint when a snippet holds the lock;
`themes:setAccent` and `themes:resetAccent` refuse with
`ACCENT_LOCKED_BY_CSS` and write nothing. A snippet that is off is not applied,
so it neither changes the shown accent nor locks the picker. A folder theme
whose `theme.css` leaves the accent tokens alone derives accent copies from its
effective colours and copies `theme.css` into the new copy. The editor contrast
warning checks the effective colours, including `theme.css` after the draft
tokens. `themes:getAccent` also compares the effective text and accent colours
with `themeContrastWarning()`: for a custom theme, when text on the accent is
below the shared `CONTRAST_WARNING_RATIO` of 2:1 it sends an optional English
`contrastWarning`, which the panel shows in `themeAccentWarning` below the
hint. Built-in themes never send the warning for their own designed colours;
custom themes, copies of built-ins and user CSS overrides on a built-in do. It
is a warning only; the controls stay usable unless the accent is locked by CSS.

While the native colour picker is open, each `input` event previews the picked
accent live on the token layer using the same readable-accent derivation and
contrast warning as saving, without writing to disk or changing the selected
theme. `change` commits through `themes:setAccent`; closing the picker without a
change restores the saved layer, and locked or unavailable controls still ignore
input events. Pads keep their own optional local
`--pad-accent` colour (Step 13); without one they follow the theme accent. The
theme accent drives the app chrome, buttons, focus rings, active selections,
drop highlight and the on-screen deck navigation and focus tokens.

## Themes page and two fixed tabs (Steps 10, 15 and 16)

The sidebar has its own `Themes` item (`navThemes`, order: Sounds, Deck, Themes,
Audio routing, Extensions, Settings). It opens the full-page `themesView` page
(`section.themePageView`) with a `pageHead` title and English summary. There is
no separate close button and no target dropdown: actions apply to the selected
card, Escape returns to the previous view, and every theme control lives on
this page. Settings has no Appearance section or theme controls, and
`viewHooks.settings` is removed.

The page header on the Themes tab holds search (`themeSearch` with the shared
`searchInput` class and `.searchWrap` shell, identical to the Sounds search),
`Import` (`btnThemeImport`) and `New theme` (`btnThemeNew`). Below it the fixed
`themeTabs` tablist holds two tabs, `Themes` (`themeTabThemes`) and
`Custom CSS` (`themeTabCss`), with the installed count (`themeInstalledCount`)
on the right. Clicking a tab or pressing Enter/Space switches tabs; Left/Right
and Home/End move between them.

- **Themes tab (`themePanelThemes`):** `themePanelChoices` holds two
  collapsible groups in order: `Your themes` for every `user-...` theme
  (imported, created, duplicated or accent copies) and `Built-in` for the
  twelve built-ins. Each group has a header button (`themeGroupToggle`) with
  the group name (`themeGroupLabel`), its theme count (`themeGroupCount`) and
  a chevron; `aria-expanded` shows the state and Enter/Space or a click folds
  the group. Both groups start open. The fold state is app-wide UI state in
  `localStorage` under `sidetone.themeGroups.v1` (not theme data or a profile
  setting), so it survives a restart. Search works over both groups: matching
  folded groups open while a query is active, groups without matches hide,
  and clearing the query restores the saved fold state. An empty `Your themes`
  group shows `No custom themes yet. Use Import or New theme above to add
  one.` with the existing header buttons nearby. Each card (`themeGroupGrid`
  five-column grid) has a preview (`themeChoicePreview` with `themePreviewSide`,
  `themePreviewMain`, `themePreviewBar`, `themePreviewDot`) and a second line
  `Built-in` or `Custom`. Cards are `role="radio"` buttons with `aria-checked`
  in the group `role="radiogroup"`; the active card has `.active` and a check
  mark, and the footer keeps its name even when its group is folded.
- **Selected footer:** `themeSelectedText` reads `<Name> is selected. Open it to
  edit its colours or export it.` for a built-in theme and `<Name> is selected.
  Open it to edit its colours, export it or delete it.` for a custom theme. The
  accent card (`themePanelAccent`
  with `themeAccent`, `themeAccentValue`, `btnThemeAccentReset`,
  `themeAccentHint` and `themeAccentWarning`) stays in the footer with the same
  `theme.css`/snippet lock rules (`ACCENT_LOCKED_BY_CSS`), `user-...` copy on
  built-in themes, reset, optional contrast warning and live preview as before.
  The footer actions are `Edit theme` (`btnThemeEdit`), `Export`
  (`btnThemeExport`), `Duplicate` (`btnThemeDuplicate`) and `Delete`
  (`btnThemeDelete`), all acting on the selected card.
- **Opening and closing:** `openThemesPanel()` stores the previous view and
  opener, then switches to `themes`. Opening from the sidebar keeps focus on
  `navThemes`, like extension panels; returning to the page focuses the active
  card (fallback: `themeTabThemes`). Escape or `closeThemesPanel()` restores the
  previous view and the opener if it is still usable and falls back to
  `navThemes` otherwise. When the theme editor is opening, open or saving, or
  the delete confirmation or a Custom CSS dialog is open, the page stays open
  and the dialog handles Escape first. The global capture-phase Escape handler
  in `src/renderer.ts` returns early in the `themes` view so it never calls
  `stopAll` by accident.
- **Focus and keyboard:** Enter or Space on `navThemes` opens the page; Tab
  reaches the search field, Import, New theme, the tabs, the group headers, the
  visible cards, the accent picker and the footer actions. Arrow keys, Home and
  End move through visible cards and skip folded groups, keeping focus inside
  the list after the redraw. Cancel, Escape and Save in
  the editor return focus to the selected card; after delete focus returns to
  the new active card; import, export and duplicate restore focus to their
  button after the action finishes.
- **Custom CSS tab (`themeCssTab`):** a left snippet card holds
  `themeCssSnippetList` rows with a `.themeCssToggleInput` on/off toggle and a
  `.themeCssSnippetPick` button each, `+ New snippet` (`btnThemeCssNew`), the
  Rename/Delete tools, the Good to know text and `Colour tokens (71)`
  (`btnThemeCssTokens`) which opens `themeTokensDialog` (`themeTokensHint`,
  `themeTokensList`, `btnThemeTokensClose`) with all 71 `COLOR_TOKENS` and a
  hint that explains `:root` rules and `var(--token)` in element colour
  properties. The right editor card
  (`themePanelCss`) holds `Use my CSS`, the snippet name, `Save snippet`,
  `Save and apply`, `Undo changes`, `Insert example`, the code area, status
  line and the Ctrl+S / Tab hints. The hidden legacy select
  (`themeCssSnippet`) stays for the existing logic and tests. Only one snippet
  per theme is active: turning another snippet on first runs the unsaved-CSS
  prompt when the editor is dirty, then turns the current snippet off and the
  chosen one on; off snippets keep their CSS text and the editor shows
  `This snippet is off. "X" is on.` while another snippet is active. Existing
  profiles, restores, imports and exports with several enabled snippets keep
  the first enabled snippet (sorted by name for files) and turn the rest off.
  Tab aligns a single caret to the next two-space stop and indents single-line
  selections or multi-line blocks by two spaces; Shift+Tab outdents touched
  lines; at leading indentation Backspace removes one indent unit (one tab or
  spaces back to the previous two-space stop), and one Backspace undoes the
  indent inserted by a caret Tab; Escape and Ctrl+Tab keep leaving the field. Ctrl+F in the code area
  opens `themeCssFindBar` (`themeCssFindInput`, `themeCssFindCount`,
  `btnThemeCssFindPrev`, `btnThemeCssFindNext`, `btnThemeCssFindClose`) with
  case-insensitive match selection, `1 of N` or `No matches`, Enter/Shift+Enter
  stepping and Escape closing it. Because the find input keeps focus, the
  selected match is also painted in `themeCssFindHighlight`, a transparent text
  overlay above the textarea that marks the match and follows the textarea
  scroll, and the textarea scrolls the match into view while typing the query
  or stepping. The Edit theme
  page shows `themeEditorCssNotice` while an active or draft snippet overrides
  the colours, naming the snippet. Theme cards list swatches from the effective
  colours, including an active snippet, and refresh after CSS changes.
- **Layout and small windows:** at 980 px and narrower the page header wraps
  with the search and buttons still on one row, the sidebar shrinks and each
  group grid keeps five columns. All 15 cards (three custom plus twelve
  built-in) with both groups open fit without scrolling at 1440x900 and at the
  minimum window 940x620; a compact `max-height: 760px` rule shrinks the group
  headers and card rows so the headers cost no extra scroll row. Extra cards
  scroll inside `themePanelChoices`. The Custom CSS tab fills the height with
  the editor card and its textarea. All controls work in the Light theme.

`tests/theme-panel-ui.test.mjs` covers the page markup, the two tabs and tab
keys, the absence of theme controls in Settings, search, the selected footer,
keyboard open/Escape/focus return, Escape with open editor/delete dialogs,
import/export/delete, Duplicate and New theme, editor focus and focus after
delete. `tests/theme-ui.test.mjs` also covers the group counts, fold on click
and Enter/Space, remembered fold state read from storage on a fresh boot,
search opening folded groups and restoring the saved state, the empty
`Your themes` line and a selected card in a folded group. The other theme UI
tests, `tests/theme-accent-ui.test.mjs`, `tests/theme-css-ui.test.mjs`,
`tests/theme-editor-ui.test.mjs` and `tests/theme-manage-ui.test.mjs` use
`themePanelChoices` as the card host.

## Importing, exporting and deleting themes

The rules live in `electron/theme-management.ts` (`createThemeManager` in
`electron/theme-service.ts` style, independent of the UI).
`electron/ipc-themes.ts` binds the pickers, the save dialog and one shared
action queue with theme selection and accent edits;
`src/renderer-theme-manage.ts` binds the panel controls, panel open/close wiring,
focus return and confirmation dialog with English messages, and
`src/renderer-theme.ts` calls it after drawing the cards. The footer actions
apply to the selected card (the active theme); card selection and accent edits
are ignored while a management action runs. Duplicate (default `<Name> copy`)
and New theme (`New theme`, `New theme 2`, ...) copy the selected theme
through `duplicateTheme`, select the copy and return it; New theme then opens
the editor on the new copy.

- **Import:** the file picker accepts version 1 and complete portable version 2
`.sbtheme` files, and `ThemeService.importTheme` also accepts a version 2 theme
folder with `theme.json` (and optional `theme.css`). Version 1 files store as
loose `<id>.sbtheme` files; version 2 files and folders store as version 2
folders, together with any imported CSS snippets under the target theme id. The
service validates the format and limits (64 KB per theme.json or version 1
file, 64 KB for `theme.css`, 64 KB per CSS snippet, at most 20 snippets per
theme, 200 custom themes, 5 MB total including `.bak` backups and snippets)
and stores through the existing queue and atomic write. Invalid files, invalid
CSS (with the English validator explanation), unsupported versions, oversize
files and limit errors become clear English messages and write nothing.
- **Name or id clash:** before writing, import compares the file name and its
  optional source `id` with every custom theme (case-insensitive name, exact
  `user-...` id). Built-in themes are never replaced or counted as clashes. A
  new name without a clash imports directly with no question and gets a free
  `user-...` id. On a clash the UI asks `Replace existing theme` or
  `Add as a copy` (and `Cancel` imports nothing): `Replace existing theme`
  updates the existing theme in place, including its colours, `theme.css`,
  name, imported snippets and their on/off state, and removes snippets that
  are not in the file; it keeps the existing id and also updates a version 1
  loose theme into a version 2 folder when the file needs one. `Add as a copy`
  keeps the existing theme untouched, creates a new `user-...` id and a free
  name (for example `Harbor (2)`, then `Harbor (3)`), and attaches the copied
  snippets to the new id. The confirmation message names the imported theme
  and its snippet count, for example `Theme "Harbor" imported with 2
  snippets.` or `Theme "Harbor" replaced with 2 snippets.`.
- **Atomic import:** all validation, conflict resolution, snippet planning and
  the combined 5 MB check happen before any write. Snippet files are staged and
  written first, then the theme file or folder is stored atomically. If any
  write fails, the previous snippet files are restored byte-for-byte and a
  failed theme write removes the newly written snippets and restores the old
  theme files, backups and loaded state. A failed import leaves the existing
  theme and its snippets exactly as they were.
- **Export:** all themes (built-in, version 1 custom and version 2 folder)
  export through the save dialog as one complete `.sbtheme` file in existing
  format version 2. The save dialog starts in the system Downloads folder
  (`app.getPath('downloads')`) and the user can browse elsewhere. Multiple
  enabled snippets in a theme export with only the first enabled, so imports
  stay single-active. It contains the complete colour tokens (never fonts), the
  optional `accentFrom`, the theme's `theme.css` as `css` when present, a
  top-level `id` with the source theme id, and a `snippets` array with every
  loose CSS snippet of that theme (`{ name, css, enabled }`), sorted by name.
  `enabled` is the snippet's `Use my CSS` on/off state, so a theme with an off
  snippet looks the same after import without changing the receiver's built-in
  or base theme. Exports without `css`, `snippets` or `id` keep the old shape
  and still import. Built-ins get all colour tokens from their built-in
  definition; custom themes keep their stored tokens, `accentFrom`, CSS and
  `enabled` states. The `.sbtheme` extension is added when missing, and the
  file writes atomically. Exporting a theme does not change the active
  selection.
- **Delete:** built-in ids cannot be deleted. Deleting a custom theme removes
its loose `.sbtheme` file or its whole version 2 folder (theme.json, theme.css
and their `.bak` files), plus its loose custom CSS snippets. The UI asks for confirmation in an English dialog and names the target theme.
Delete acts on the selected footer card, which is the active theme; to delete
another custom theme, select its card first. Deleting the active custom theme
first saves `settings.themeId = dark`
through `persist(false)`, then removes the files and updates the window theme;
when the save fails the choice is rolled back and the theme stays. The
management layer also supports deleting a non-active custom theme; that leaves
the active selection alone, and when the active theme is an accent copy,
deleting its source custom theme keeps the active copy and its file. Its `accentFrom` still points at the removed source, so the existing
reset route restores the stored original accent on the copy. A non-active
custom delete does not touch `settings`. The service removes the backup and
folder entry before the primary `.sbtheme` file, so a failed cleanup leaves a
loadable theme. Deleting a custom theme also removes its loose custom CSS
snippets, both in `ThemeService.deleteTheme` and through the optional
`deleteThemeCss` callback in the manager; snippets of built-in and other themes
stay. The delete dialog warns that custom CSS snippets are deleted only when
that theme actually has snippets (or its active draft is dirty), and deleting
the active theme while its snippet has unsaved edits first asks Save / Discard /
Cancel. The export default file name also avoids Windows
reserved device names such as `CON`.
- **Duplicate and New theme:** Duplicate copies the selected theme into a new
  active `user-...` custom theme with a unique name (`<Name> copy`, `<Name>
  copy 2`, ...) and saves that selection. A copy of a built-in keeps all 71
  colour tokens, including deck and semantic colours, so it matches the source
  exactly. New theme duplicates the selected theme as `New theme` (or the next
  free number), selects it and opens the theme editor. Both ask about unsaved custom CSS
  before the active theme changes, and roll back the new copy when saving the
  selection fails. If the copy cannot be removed during rollback, the error
  says so instead of claiming nothing changed.
- **Messages:** the Themes page controls, confirmation dialog, status line and
  error messages are English; existing labels from earlier steps stay as they
  were.

## Theme editor

The Themes tab footer has an **Edit theme** button for the selected card. Its
title follows the selected theme and the button is disabled with an English
title when editing is unavailable, no theme is selected, another theme action
is running, or an accent save is in flight. **Edit theme** opens the full-page
colour editor (`themeEditorPage`) in place of the Themes tab (`themePageMain`
is hidden; the sidebar keeps `Themes` active). The page follows screen-T2:

- A back link `← Themes`, the heading `Edit <Theme name>` and a short subtitle.
- `Reset all colours`, `Cancel` and `Save` in the page header.
- A **Live preview** card with a small app mock, the theme name, the metadata
  line (`Built-in theme · based on Dark` or `Custom theme · based on Dark`),
  the name and description fields for custom themes, six accent swatches and
  the built-in copy note. The note keeps the earlier wording: saving creates a
  custom copy named `<Name> custom` (`Dark custom`, or the next free number)
  and colours you do not change keep their saved values.
- A **Colours** card with the search field and all 71 `COLOR_TOKENS` in seven
  collapsible groups from `THEME_EDITOR_GROUPS`: Core colours (16), Surfaces &
  lines (8), Text & icons (9), Feedback (10), Deck (19), Pads & collection (4)
  and Effects & shadows (5). Core colours and Surfaces & lines start open; the
  others start collapsed. Each group heading is a button with
  `aria-expanded`/`aria-controls`, its colour count and a row per token.

Each token row shows the label and token name, a native colour field, a
`#rrggbb` or `#rrggbbaa` text field and a per-colour **Reset** button. Valid
values apply immediately while dragging or typing; invalid values show
`Use a colour like #6f4bf0 or #6f4bf080.`, keep the last valid preview colour
and block Save until corrected. Translucent tokens keep their alpha in the
value field as `#rrggbbaa` (`editorValueHex`), so the four alpha tokens such as
`--deck-rim` keep a visible translucent value instead of turning black; the
native colour picker shows an opaque preview composited over the effective
surface (`editorPickerHex`). Reset returns that token to the reset value for
  the opened theme and is disabled when the token already has that value: a
  built-in theme resets to its own colour, and a custom theme resets to its base
  theme's colour (Dark or Light). Reset after a change saves the chosen hex
  explicitly, also when the original custom colour was translucent; untouched
  raw values stay raw in the saved copy.

The search field filters rows and groups by token name, label and current hex
value, case-insensitively. Matching groups open automatically; a group heading
can still collapse matching rows. Clearing the search restores the normal
collapse state, and a query with no matches shows
`No colours match "<query>".`

The preview card mock and its accent swatches use the effective tokens after
`theme.css`, so they match the live preview and contrast warning. The accent
swatches come from
`THEME_EDITOR_ACCENT_SWATCHES` (Teal, Purple, Orange, Blue, Rose, Grey).
Clicking one sets `--accent`; the matching swatch is marked `aria-pressed`.
**Reset all colours** opens the `themeEditorResetDialog` confirmation with the
number of colours and the reset target name; confirming sets every token to
its reset value (the built-in's own colours, or the custom theme's base theme
colours) and recomputes the dirty state, while cancelling keeps the draft.
The status row shows `Unsaved changes.` while token values, name or description
differ from the saved values.

Opening the page previews the selected theme immediately; when the selected
theme is not the active theme the active theme's loose custom CSS snippet layer
is hidden during the preview, and Cancel/Back/Escape restores both the
previously active theme and that layer and returns focus to its card, while
Save switches to the saved result. Preview writes only the renderer token layer
(`sidetone-theme-tokens`); for a version 2 folder theme the editor also receives
its validated `theme.css` and appends it after the draft tokens, so preview and
contrast checks match the saved look. The saved theme, selection and profile
files are untouched until Save.

The editor session captures the active `{ id, css }` token layer when it opens
and cancels from that snapshot without a main round trip. **Cancel**, the back
link and Escape roll back every preview change, restore the previously active
theme exactly (including translucent stored colours) and return focus to the
active theme card. Escape first closes the Reset all confirmation when it is
open. While Save is in flight the fields, Save, Cancel, Back, Reset all,
swatches and search are disabled and Escape cannot start a second save. If main
sends an external settings change while the editor is open and the active theme
stays the same, the editor and its live preview stay open. If the active theme
changes (for example the tray `Reset appearance`), the editor closes without
rolling the previous theme back, and a late editor result does not reopen or
refocus the old theme. A
failed save keeps the page open with the draft preview, shows an English error
in the status line and toast, re-enables the controls and returns focus to Save.
If an invalid hex sits in a collapsed group or behind a search filter, Save
clears the search, expands that group, scrolls the row into view and focuses the
field, with the token label in the status line.
The first field (the name for a custom theme, the Background hex field for a
built-in) gets initial focus. The colour list and preview card scroll inside
the page, with a two-column token grid that becomes one column below 1180 px
and a stacked single-column layout below 840 px, so the page stays usable at
940×620 and 125% scaling without horizontal overflow. A click on another
sidebar item while the editor page is open runs the unsaved-changes check:
with edits it opens `themeEditorUnsavedDialog` (`Cancel`, `Discard`, `Save`)
and with no edits it switches directly. Cancel (or Escape in the dialog) keeps
the editor page and draft intact; Discard rolls back the preview and closes
the editor before the switch; Save writes the theme, closes the editor and
switches, and a failed save stays on the editor with its error. The chosen
panel opens normally, the target sidebar item gets focus, and returning to
Themes shows the normal Themes page with no old editor session. A click on
Themes itself keeps the editor open.

Saving a built-in creates a unique `user-...` copy (for example `Dark custom`,
or `Dark custom 2` when that name exists) with description `Custom theme based
on Dark.`, switches to it and leaves the built-in unchanged. A built-in copy
stores all 71 built-in raw colour values with the changed tokens overlaid.
Saving a custom theme edits it in place, including its name and description;
built-in name and description fields are hidden and disabled. Custom theme
names must not be empty; plain text and length rules come from the `.sbtheme`
v1 parser (1–60 characters for a name, at most 200 for a description).

The save request sends all 71 colour values plus `changedTokens`, the tokens
whose value differs from the opened theme. Main validates every submitted
colour, requires all 16 core tokens and accepts any `COLOR_TOKENS` entry in
`tokens` and `changedTokens` through the theme service (same queue, atomic
temp/sync/rename write, 64 KB file limit, 200-theme limit and 5 MB total limit).
For a custom theme, only `changedTokens` are overlaid on its raw stored
`overrides`, so untouched values such as `#10141880` or `rgb(...)` keep their
exact saved value and `accentFrom` and optional overrides are preserved; an
explicit edit or Reset replaces that token with the chosen hex value. If
saving the new theme selection fails, the previous selection is kept; main
removes a newly created copy or restores the previous custom version, and the
English error says when that compensation also failed instead of claiming
nothing changed.

The contrast rule is shared with the accent picker through
`CONTRAST_WARNING_RATIO` (2:1) in `src/shared/theme-editor.ts`: for a custom
theme, when `--on-accent` on the resolved `--accent` is below 2:1, an English
warning shows the ratio and says `You can still save.` Untouched built-in
themes never show the warning; custom themes, copies of built-ins and edits to
a built-in do. Saving is never blocked by this warning. Pad ink selection uses its own `CONTRAST_MIN_RATIO`
(4.5:1) readability target and does not warn. All editor texts are English.
The shared helpers live in `src/shared/theme-editor.ts`, the save rules in
`electron/theme-management.ts`, and the page logic in
`src/renderer-theme-editor.ts`; `tests/theme-editor.test.mjs`,
`tests/theme-editor-management.test.mjs`, `tests/theme-editor-ui.test.mjs`,
`tests/theme-panel-ui.test.mjs` and `tests/theme-ipc.test.mjs` cover the editor.

## Custom CSS (Steps 11 and 20)

The **Custom CSS** tab has a snippet list card on the left and the editor card
on the right. The left card shows `Snippets for <Name>` (`themeCssFor`), one
row per saved snippet with an on/off toggle and a pick button, `+ New snippet`
(`btnThemeCssNew`), `Rename` and `Delete`, the Good to know text and two
buttons: `Colour tokens (71)` (`btnThemeCssTokens`), which opens
`themeTokensDialog` with all 71 allowed tokens and a hint (`themeTokensHint`)
that explains `:root` rules and `var(--token)` in element colour properties,
and `UI elements` (`btnThemeCssElements`), which opens `themeElementsDialog`
with the 13 allowed class selectors (`.sidebar`, `.nav-buttons`, `.buttons`,
`.cards`, `.page-headers`, `.top-bar`, `.pads`, `.pad-names`, `.pad-details`,
`.collection-tabs`, `.inputs`, `.search-bars`, `.dialogs`), their real app
targets, the safe properties and the colour-token properties. The right card
(`themePanelCss`) has a `Use my CSS` checkbox, a snippet name field
(prefilled with `<name> copy` when a snippet is selected),
`Save snippet`, `Save and apply` (also Ctrl+S anywhere in the card or editor),
`Undo changes`, `Insert example` (inserts the full Warm Studio sample from
`THEME_CSS_EXAMPLE` in `src/shared/theme-css-example.ts`: a `:root` palette
plus all 13 allowed element selectors, with safe properties and
`var(--token)` colours), the large textarea with its own scrollbar,
a hint, an `Unsaved changes.` marker and a status line that always starts with
the on/off state (`Your CSS is on.` or `Your CSS is switched off.`) before any
save or error message. The hidden legacy select (`themeCssSnippet`) stays for
the existing logic and tests. The cards use the same Sidetone cards, colours
and theme tokens; rows wrap on narrow windows and work with the Light theme.
All controls and messages are English. The shared rules live in
`src/shared/theme-css.ts`, the main-process file store in `electron/theme-css.ts`,
the IPC handlers in `electron/ipc-themes.ts` and the controller in
`src/renderer-theme-css.ts`.

- **Files and names:** each snippet is one loose `<name>.css` file directly in
  `userData/themes`, next to the `.sbtheme` files and never inside them. The
  first line is a metadata comment
  `/* sidetone-snippet {"name":"Neon","theme":"dark"} */`; the display name
  and theme link stay in that header, so editing the CSS or renaming the file
  in Explorer keeps the snippet name. New snippets do not write an `element`
  header field: the selector is part of the CSS box, for example
  `.buttons { ... }` next to `:root { ... }`. Files from the first per-element
  version with `"element":"<id>"` still load: their declarations-only CSS is
  wrapped in `.<id> { ... }` on read, saved back without the field, and an
  unknown element id is rejected as invalid metadata. Off snippets add
  `"enabled":false` to the same header; files without the field are on, and a
  non-boolean `enabled` is rejected as invalid metadata. A file
  renamed outside Sidetone is also found again on the next Save while the app
  stays open. Snippet names are
  plain single-line text of at most 60 characters; file names use a safe
  lowercase slug (Windows reserved device names get a `-css` suffix), and only
  bare `.css` names inside the themes folder are accepted. At most 20 snippets
  per theme, and at most 64 KB of CSS per snippet, are allowed. Writes go to a
  temporary file, flush with `sync()` and rename over the target. A failed
  validation or write leaves the existing file untouched. The 64 KB limit is
  per snippet CSS file (the store allows 1 KB extra for the metadata header).
  All 13 selectors with all 26 safe properties in one box use 16,360 bytes at
  typical 31-character values and peak at 59,962 bytes at the validator's
  160-character value maximum, so 64 KB (65,536 bytes) still fits the worst
  valid case; an over-limit snippet gets a clear error and is never truncated
  or dropped. The snippet validator accepts 21 bytes extra so a maximum-size
  old declarations-only element snippet still fits after its selector wrapper
  is added. A converted old snippet over 64 KB still loads and applies, but its
  CSS must be 64 KB or less before it can be saved in the new format.
- **Colour and element CSS:** a snippet (`validateSnippetCss`) is one CSS box
  with `/* ... */` comments, `:root { --token: value; }` colour blocks and
  element rules written as `.<element> { ... }`, for example
  `.buttons { background-color: #151a20; border-radius: 12px; }`. Only the 13
  class selectors in `THEME_ELEMENTS` are allowed (table below). Any other
  selector, comma list, combinator, nested rule or extra brace is rejected with
  an English error that lists the allowed selectors, so nothing can escape the
  app root. `theme.css` and the `validateThemeCss` helper stay colour-only.
  Tokens must
  be one of the 71 Sidetone colour tokens. Values must be a hex colour, a CSS
  colour function (`rgb()`, `rgba()`, `hsl()`,
  `hsla()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`,
  `color-mix()`, `light-dark()`), a named colour, or `var()` that references
  another colour token with an optional colour fallback. Colour functions accept
  signed and exponent numbers, `none`, and relative colour syntax (`from`
  followed by a colour); unknown bare words inside a colour function such as
  `rgb(foo)` are rejected. Other selectors, at-rules (`@import`),
  `url()`, `content`, `expression()`, `!important`, quotes, backslashes, extra
  properties, `//` comments and blocks are rejected with an English
  explanation, both when saving and when loading from disk. Element rules in
  the same box require a selector from the fixed list and a body of
  declarations only: every declaration needs a semicolon and a property from
  the fixed safe list `THEME_ELEMENT_PROPERTIES` (`background`,
  `background-color`, borders, `border-radius`, `box-shadow`, `color`, font
  size/style/weight, spacing, `opacity`, outlines, text properties and more).
  Layout properties such as `display`, `position` and `grid`, plus `content`,
  `url()`, `expression()`, `!important`, quotes, at-rules, unknown functions
  and unknown `var()` tokens are rejected with an English reason. `var()` may
  reference any of the 71 colour tokens, and `calc()`, `min()`, `max()`,
  `clamp()`, colour functions and gradients are allowed. Colour tokens hold
  colours, so they take effect only in the colour part of colour properties
  listed in `THEME_ELEMENT_COLOR_PROPERTIES`: `background`,
  `background-color`, `border`, `border-color`, `box-shadow`, `color`,
  `outline`, `outline-color`, `text-decoration` and `text-shadow`. Other safe
  properties need normal values. Font tokens such as `--font-ui` and new token
  names are rejected. The token dialog shows `--token` names and explains
  `:root` rules and `var(--token)` usage in element colour properties; the UI
  elements dialog shows each allowed class selector with its real target, the
  safe properties and the colour-token properties. At render time
  `snippetCssForLayer` maps each allowed class selector to its real app
  selector, for example `.buttons { ... }` becomes `.btn { ... }` and
  `.nav-buttons { ... }` becomes `.sideNav .navItem { ... }`. Line endings are
  normalized to LF so a CRLF file does not appear dirty after loading. Old
  `element` snippets load by wrapping their declarations in the matching
  `.<id> { ... }` rule; the old `validateElementCss` exports-declarations path
  is gone. The fixed element list (`THEME_ELEMENTS` in
  `src/shared/theme-css.ts`):

  | Allowed selector | Element id | Label | Real app selector |
  | --- | --- | --- | --- |
  | `.sidebar` | `sidebar` | Sidebar | `.sidebar` |
  | `.nav-buttons` | `nav-buttons` | Sidebar buttons | `.sideNav .navItem` |
  | `.buttons` | `buttons` | Buttons | `.btn` |
  | `.cards` | `cards` | Cards | `.card` |
  | `.page-headers` | `page-headers` | Page headers | `.pageHead` |
  | `.top-bar` | `top-bar` | Top bar | `.top-bar` |
  | `.pads` | `pads` | Sound pads | `.pad` |
  | `.pad-names` | `pad-names` | Pad names | `.pad .name` |
  | `.pad-details` | `pad-details` | Pad details | `.pad .meta` |
  | `.collection-tabs` | `collection-tabs` | Collection tabs | `.tab` |
  | `.inputs` | `inputs` | Text fields and dropdowns | `.edInput, .edSelect` |
  | `.search-bars` | `search-bars` | Search bars | `.searchWrap` |
  | `.dialogs` | `dialogs` | Dialogs and drawers | `dialog, .drawer, .addWindow, .themeDeleteDialog, .whatsNewDialog` |

  Each of these 13 selectors accepts the same safe property list and
  colour-token guidance above. `.top-bar` is the whole window bar strip, from
  the logo block on the left to the window buttons on the right. It holds the
  brand, the active page title and actions, and the window buttons. The brand
  block, the page slot and the window buttons have no background of their own:
  they show the bar background and inherit its text colour, so a bar rule paints
  the full width and stays readable on the logo and the window buttons. An
  active page header inside the bar does not paint its own background, border,
  outline or text shadow, so a `.page-headers` rule does not cut into the bar;
  controls with their own surfaces keep their readable text colour. Its CSS
  changes only the look; the drag region, window buttons and controls stay in
  place. A custom window bar replaces the native frame on Windows and Linux.
  macOS keeps its native traffic lights and hides the custom window buttons.
  `theme.css` stays colour-only: it accepts no element selectors or element
  rules. Per-element CSS lives only in snippets.

  The fixed safe property list (`THEME_ELEMENT_PROPERTIES`): `background`,
  `background-color`, `border`, `border-color`, `border-radius`,
  `border-style`, `border-width`, `box-shadow`, `color`, `font-size`,
  `font-style`, `font-weight`, `letter-spacing`, `line-height`, `margin`,
  `opacity`, `outline`, `outline-color`, `outline-offset`, `outline-style`,
  `outline-width`, `padding`, `text-align`, `text-decoration`, `text-shadow`
  and `text-transform`.
- **On/off toggle and one active snippet:** the `Use my CSS` checkbox controls
  the active snippet's `enabled` state, and each snippet row in the list has
  its own on/off toggle through the same `themes:cssSetEnabled`; there is no
  second stored flag. Only one snippet per theme is active. Turning a snippet
  on switches the editor to it and turns every other snippet of that theme off;
  when the editor has unsaved CSS and another snippet is turned on, the Save /
  Discard / Cancel prompt runs first. Turning the selected off snippet back on
  keeps its unsaved draft. Turning a snippet off keeps the file and all CSS
  text; when it was active the `<style id="sidetone-theme-custom-css">` layer is
  cleared and the status line shows `Your CSS is switched off.`; turning it on
  applies the CSS again and shows `Your CSS is on.`. For a new draft the
  checkbox sets the state used when the snippet is first saved and does not
  write to disk by itself. Saving an off snippet (and Save snippet or Rename on
  one) keeps it off; an off snippet never silently turns on or loses its text.
  Loading an off snippet shows its text, leaves the layer empty and shows the
  off status. While another snippet is on, the editor shows `This snippet is
  off. "<Name>" is on.`. The checkbox is disabled in safe mode, when CSS is
  disabled for the session, when the snippet failed to load or another action
  is in flight.
- **Applying CSS:** the renderer validates the CSS box again with
  `validateSnippetCss` and maps the allowed class selectors through
  `snippetCssForLayer`: `.buttons { ... }` becomes `.btn { ... }`,
  `.nav-buttons { ... }` becomes `.sideNav .navItem { ... }`, and the other
  selectors map through the table above. It writes an enabled snippet into a
  separate `<style id="sidetone-theme-custom-css">` layer after the token layer
  (`sidetone-theme-tokens`), so it applies on top of the active theme without a
  restart. The token layer contains the theme's generated
  colours followed by that theme's own `theme.css` when it is a version 2
  folder theme; a loose custom snippet layer therefore applies after both. A
  snippet that is off contributes no layer, so the theme's own tokens and
  `theme.css` show through. Built-in themes can have snippets without changing
  the theme file or its tokens. The layer is cleared when the snippet is
  deleted, turned off, or has no usable CSS, and it is replaced when the theme
  switches or another snippet loads. The sound editor waveform resolves
  `--accent`, `--text`, `--ok` and `--surface` one token at a time, including
  translucent colours and CSS functions, so one odd token does not force Dark
  fallbacks for the other waveform colours. A failed load shows the English error,
  keeps the working CSS and textarea draft, disables editing for the broken
  snippet and still allows `Delete`. The accent picker refreshes after every
  layer change so it shows the snippet's real accent and lock state.
- **Live preview:** while typing in the textarea, the renderer waits 180 ms
  and then validates and applies the draft locally to the custom CSS layer
  when the syntax is valid. Preview never writes to disk: only
  `Save and apply` (or Ctrl+S) or `Save snippet` stores the CSS in the snippet
  file. `Unsaved changes.` stays visible while the draft differs from the saved
  snippet, and the status line returns to the on/off state after a valid
  preview. The accent picker and its snippet lock follow the preview CSS while
  it is shown, and accent changes stay disabled until the preview is saved or
  undone; after `Undo changes` or a save the picker returns to the saved
  snippet state. When the draft is invalid, the last working layer stays on screen and
  an English `Could not apply custom CSS: ...` error appears below the editor.
  Preview pauses are cancelled when saving, undoing, loading a snippet,
  switching themes or leaving the panel; cancelling a Rename or Delete dialog
  leaves a pending preview in place. `Undo changes` restores the saved text and
  layer, and `Insert example` inserts the full sample from `THEME_CSS_EXAMPLE`
  at the cursor. The sample starts with a `/* Sample snippet: ... */` comment,
  styles every allowed selector with safe properties, avoids unsafe layout
  properties such as `display`, `position` and `grid`, and uses a warm dark
  palette whose main and muted text pairs stay above 4.5:1 contrast. It is a
  normal draft: `Undo changes` restores the saved text, or save it as a
  snippet and use Delete.
- **Keyboard in the editor:** Tab aligns a single caret to the next two-space
  stop; a single-line selection is replaced by two spaces, and a multi-line
  selection indents each touched line by two spaces. Shift+Tab outdents touched
  lines by one indent unit (one tab or up to two leading spaces). At leading
  indentation Backspace removes one indent unit (one tab or spaces back to the
  previous two-space stop); one Backspace right after a caret Tab removes that
  inserted indent. Enter inserts a newline and keeps the leading indentation of
  the line above. Ctrl+F (or Cmd+F) opens `themeCssFindBar` in the code area,
  with case-insensitive match selection and highlighting, `1 of N` or `No
  matches`, and Enter / Shift+Enter or Previous / Next stepping; Escape closes
  the find bar. Escape in the code area leaves the textarea (`blur`) and keeps
  the Themes panel open; Ctrl+Tab also leaves the field. Editor edits use the
  browser edit command so native undo and redo still work. Ctrl+S (or Cmd+S)
  runs `Save and apply` from the editor, the snippet name field or anywhere in
  the card.
- **Unsaved safety:** the textarea is dirty when its text differs from the
  saved snippet (or from empty for a new draft). Loading another snippet,
  switching themes, saving an accent that creates a theme copy, saving a
  built-in theme edit and restoring a profile or backup first ask
  `Save` / `Discard` / `Cancel` when custom CSS is dirty. Save runs the normal
  Save flow (using the snippet name field for a new draft); a validation error
  keeps the draft and the existing snippet. While a CSS save, load, rename or
  delete is in flight, theme cards, accent controls, the editor and other CSS
  controls wait, and each operation checks that the active theme is still the
  same before it applies CSS or updates the panel. Rename keeps unsaved
  textarea edits and only changes the name, file and saved baseline. Delete
  asks for confirmation first, removes the file and loads the next sorted
    snippet or clears the layer. The panel stays open with Escape while any CSS
  dialog is open.
- **Profile restores and backups:** profile manifests and automatic backups
  carry an optional `snippets` list with every loose snippet (`file`, `name`,
  `themeId`, `enabled` and `css`; legacy `element` entries are converted on
  restore), always including off snippets. A new profile
  or backup therefore restore replaces the live snippets with the profile's set
  while keeping each on/off state; snippets of custom themes not present in the
  restored theme list are ignored. Old profiles and backups without a `snippets`
  field keep the existing local snippets for built-in and restored custom
  themes and drop snippets of removed custom themes. Invalid snippet entries
  are skipped with a log line like invalid themes. A safety copy written before
  a restore stores `library.json`, moved old sounds, `themes.json` and
  `snippets.json` (the previous snippets including off state). Before a profile
  or backup restore starts, the renderer asks the same Save / Discard / Cancel
  question when custom CSS is dirty.
- **Active snippet and restart:** the active snippet choice is remembered in
  memory for the running app (last loaded or saved snippet per theme). After a
  restart the first snippet in sorted order loads. A main-process appearance
  reset while a snippet has unsaved edits asks Save / Discard / Cancel before
  switching; Cancel restores the previous theme selection in main and the
  renderer and keeps the draft and its CSS layer.
- **Tests:** `tests/theme-css.test.mjs`, `tests/theme-css-ui.test.mjs` and
  `tests/theme-css-ipc.test.mjs` cover validation, metadata and file names,
  externally renamed files, CRLF loading, limits, invalid save/load keeping the
  existing snippet, unsaved Save/Discard/Cancel flows, busy-state theme
  guards, deleting the active theme with unsaved CSS, applying/removing the CSS
  layer on theme switches, deleting snippets and themes, live preview with a
  short pause and error rollback, Tab/Shift+Tab/Backspace/Enter/Escape, Ctrl+S and
  the Ctrl+F find bar, the
  `Use my CSS` checkbox and status line, `Undo changes`, `Insert example`,
  saving with the snippet name field, and profile restore preservation and
  pruning. The toggle, accent lock, profile/backup snippet round trip and
  safety copy are covered there and in `tests/theme-ipc.test.mjs`,
  `tests/theme-accent-ui.test.mjs`, `tests/profile-pack.test.mjs`,
  `tests/auto-backup.test.mjs` and `tests/library-ipc.test.mjs`.

## Themes in profiles and automatic backups

### Step 7 plan

- `bundleCurrentProfile` snapshots every stored custom theme (id, canonical
  document, and `css` for a version 2 folder theme) through
  `snapshotThemesForProfile` in `electron/theme-management.ts`. Manual profile
export and automatic backups use the same bundle, so both carry the same
themes, accent copies, folders, loose files and `accentFrom` data.
- The private profile manifest gets an optional `themes` list of
  `{ id, document, css? }` entries. Version 1 entries stay loose files; version 2
documents restore as folders with `theme.json` and optional `theme.css`.
  Profiles and automatic backups made before this step have no `themes` field.
  Restoring one leaves the local custom themes in place, so old files keep
  working and migrate without a rewrite.
- `parseProfileThemes` validates the optional `css` with the shared colour-only
  validator. Invalid CSS or CSS on a version 1 entry skips that entry with an
  English reason and a log line; the rest of the profile restores.
- On restore, `parseProfileThemes` validates every theme and skips an invalid,
  duplicate or built-in entry with a log line instead of failing the profile.
  The settings normaliser then checks the restored `themeId` against Dark,
  Light and the valid themes in the profile. A missing or invalid active theme
  falls back to Dark.
- `ThemeService.replaceThemes` stages the whole profile theme set in a
  temporary folder, keeps loose `.css` snippets for built-in themes and for
  custom themes in the restored profile (snippets of removed custom themes are
  pruned), swaps it with the live `userData/themes` folder, and returns
  a commit/rollback handle. The profile restore swaps themes and writes the
  library atomically: if the library write fails, the old theme folder and
  loaded list come back, the old library stays in place, and staged sounds and
  covers are removed. A safety copy written before the restore also stores the
  previous themes in `themes.json`, so restoring that safety copy brings the
  old themes and active selection back.
- The existing limits stay enforced on restore: at most 64 KB per theme.json
  or version 1 file, 64 KB per theme.css, 200 custom themes and 5 MB total
  including CSS and backups. A profile that exceeds a limit is refused before
  anything changes, with an English message; the profile file and the current
  library stay untouched. The theme queue is shared with profile restores, so
  theme edits cannot interleave with a swap.
- The automatic backup fingerprint includes the stored themes and CSS snippets,
  so adding, deleting or editing a custom theme, accent copy, snippet or on/off
  state makes the next automatic backup notice a change. After restoring an
  automatic backup, the state file remembers the restored theme fingerprint too,
  so the same backup is not copied again.
- The profile preview shows English warnings when a profile includes themes,
  contains theme entries that will be skipped, or would hit a theme limit; the
  latter also names the profile as refused before anything changes. The Backups
  drawer shows the custom-theme count (or `no custom themes` for an empty
  list), and the restore confirmation says whether the backup replaces the
  current themes with its own list, removes them for an empty list, or keeps
  them for old backups without a themes list. Theme-limit restore
  errors follow the same `Could not restore: ...` message as other restore errors.
- After the library and themes are committed, the remaining restore side
  effects (pending deletes, login item, window theme colour, tray menu and Deck
  pages) are best effort and logged, so a destroyed window cannot turn a
  completed restore into an error. Main passes `getThemeService` and the shared
  theme queue as required dependencies to the library, profile and automatic
  backup contexts, so a missing wire fails the build instead of silently
  writing profiles without themes.
- The rest of the restore flow keeps its existing thin IPC and renderer layer.

### Profile format details

A new profile or automatic backup has this optional field in `profile.json`:

```json
{
  "themes": [
    { "id": "user-sunset", "document": { "format": "sidetone-theme", "version": 1, "name": "Sunset", "base": "dark", "tokens": {} } },
    { "id": "user-folder", "document": { "format": "sidetone-theme", "version": 2, "name": "Folder", "base": "dark", "tokens": {} }, "css": ":root { --accent: #ff0055; }" }
  ],
  "snippets": [
    { "file": "dark-amber.css", "name": "Dark Amber", "themeId": "dark", "enabled": false, "css": ":root { --accent: #e0a84f; }" }
  ]
}
```

`document` is the same validated stored document that `.sbtheme` or `theme.json`
holds; `css` is the validated, normalised text of a version 2 folder theme's
`theme.css`, omitted when there is none. `id` keeps the `user-...` id so an
active selection and `accentFrom` references survive a restore. Each entry in
the optional `snippets` list is one loose `.css` snippet with its file name,
display name, theme id, `enabled` on/off state and validated CSS text. The
profile manifest is still private to one person. Old Sidetone versions ignore
the unknown `themes` and `snippets` fields and extra files in safety copies,
while new versions treat absent fields as the old format (local themes and
local snippets stay in place).

On restore, the safety copy folder `userData/backups/restore-...` holds
`library.json`, the moved old sounds, `themes.json` (the previous custom theme
list) and `snippets.json` (the previous custom CSS snippets including off
state). Old safety copies without `themes.json` or `snippets.json` still
  restore their library and leave the current themes or snippets alone. The
Backups drawer reads the same optional theme and snippet lists to show how many
custom themes and custom CSS snippets an automatic backup or safety copy will
bring back, and the restore confirmation and profile preview name whether
snippets are replaced, removed or kept (with their on/off state).


## Theme file format version 1 (`.sbtheme`)

A version 1 theme is one UTF-8 JSON file with the `.sbtheme` extension and a
size of at most 64 KB (65,536 bytes). It does not contain an id: the theme
service assigns a `user-...` id from the theme name when it imports the file.
A shared file therefore never claims a built-in id (such as `dark`, `light` or
`midnight`) or collides with an id that already exists in another library.

| Field | Required | Value |
| --- | --- | --- |
| `format` | Yes | The string `sidetone-theme`. |
| `version` | Yes | The number `1`. |
| `name` | Yes | Plain single-line text, 1 to 60 characters after trimming. |
| `description` | No | Plain single-line text, at most 200 characters. |
| `base` | Yes | `dark` or `light`; supplies inherited tokens and `color-scheme`. |
| `accentFrom` | No | Present on an accent copy: `{ "themeId": "<built-in id>" | "user-...", "accent": "<colour>" }`. Absent on imported or hand-made themes; only the accent picker writes it. |
| `tokens` | Yes | An object with colour token names and colour values. |

`accentFrom` is validated like the other fields: `themeId` must be a built-in id (one of the twelve ids in the table above) or a valid `user-...` id, and `accent` must be a valid colour. Files without the field load and behave exactly as before. It records which theme the accent copy came from so the reset button can restore the original accent, even after a restart or when the source custom theme was deleted.

`tokens` may contain only the 71 Sidetone colour tokens from the tables above:
the 16 core tokens, the 19 `deck-*` tokens and the 36 semantic colour tokens.
All 16 core colour tokens are required. The 19 deck tokens and 36 semantic
colour tokens are optional; a missing token inherits its value from the `base`
theme. The three `--font-*` tokens are never allowed in a theme file, because
theme files contain colours only; fonts come from the base theme.

Colour values must use one of these forms:

- `#rrggbb` or `#rrggbbaa` (six or eight hexadecimal digits).
- `rgb(r, g, b)` with integer channels from 0 to 255.
- `rgba(r, g, b, a)` with integer channels from 0 to 255 and alpha from 0 to 1.

Values are normalised when stored: hex becomes lowercase and rgb/rgba spaces
and alpha notation become canonical. Named colours, `hsl()`, `var()`, `url()`,
CSS blocks, scripts, other CSS functions and URLs are rejected. `name` and
`description` are plain text: they may not contain control characters, markup
or URLs. Unknown top-level fields, unknown token names and font tokens are
rejected with a clear error.

Example version 1 file (all 16 required core tokens shown):

```json
{
  "format": "sidetone-theme",
  "version": 1,
  "name": "Sunset",
  "description": "Warm dark colours.",
  "base": "dark",
  "tokens": {
    "--bg": "#101418",
    "--sidebar": "#151a20",
    "--surface": "#1b222a",
    "--surface-2": "#242c36",
    "--surface-3": "#303a47",
    "--text": "#eef2f7",
    "--muted": "#9aa7b8",
    "--line": "#3a4655",
    "--accent": "#d97757",
    "--accent-soft": "#35201a",
    "--accent-text": "#ffb199",
    "--danger": "#ff6b81",
    "--danger-soft": "#331820",
    "--ok": "#4fd1a5",
    "--ok-soft": "#122b24",
    "--warn": "#ffc453"
  }
}
```

### Validation and limits

The parser rejects a file that is larger than 64 KB, is not valid JSON or is
not one JSON object. Missing or unknown fields, a wrong format or a future
version get their own clear message. Versions 1 and 2 are supported; any other
version reports that this app supports versions 1 and 2.

Limits for custom themes:

- At most 64 KB per theme file.
- At most 200 custom themes.
- At most 5 MB in total for stored theme files, each `.bak` backup and loose
  CSS snippets. Theme saves and snippet saves, renames and on/off changes all
  check this combined budget before writing.

Built-in themes keep their fixed ids from the table above (`dark`, `light`,
`midnight`, `graphite`, `forest`, `amber`, `ember`, `lagoon`, `aurora`,
`rosewood`, `paper` and `sky`). Custom themes use ids that start with `user-`,
followed by lowercase letters, digits and single hyphens (at most 64
characters). The service derives the id from the theme name and adds `-2`,
`-3`, and so on when the id is already in use.

### Storage and main-process service

The theme service lives in `electron/theme-service.ts` and runs in the main
process. At startup it creates `userData/themes/` when needed, loads loose
version 1 `.sbtheme` files and version 2 folders (`<user-id>/theme.json` with
optional `theme.css`), and logs `[theme] service ready: ...`. Its list contains
the twelve built-in themes and the custom `user-...` themes. The Themes panel
reads that list through the theme IPC route above, and choosing a theme saves
it as `settings.themeId`.

Saving, importing and deleting run one at a time through an action queue, so
an import cannot see a half-finished save or delete. Version 1 writes go to a
unique temporary file in the themes folder, flush with `sync()` and rename over
the target; replacing a loose theme first writes its last valid version to
`<user-id>.sbtheme.bak`. Version 2 writes stage `theme.json` and `theme.css` in
the theme folder, write `theme.json.bak` and `theme.css.bak` for existing
files, rename the primary files after their backups, and remove CSS only after
`theme.json` succeeds. A new theme has no backup. A failed validation or a
failed write leaves the old files and the loaded list unchanged, restores the
old `theme.json` when a later step fails, and removes temporary files.

On load, a broken or oversized primary file is skipped and the service tries
its `.bak` file. For a folder theme, `theme.json` and `theme.css` each fall back
to their `.bak` file; valid backups log `[theme] recovered theme ... from its
backup` or `[theme] recovered theme CSS ... from its backup`. Invalid
`theme.css` logs an English explanation and the theme still loads with the
colours from `theme.json`; when both JSON files are broken the folder is
skipped with a `[theme]` log line and the app continues. Files whose names are
not valid `user-...` ids, including `dark.sbtheme`, `light.sbtheme` or
`midnight.sbtheme`, are ignored with a log line so they cannot replace a
built-in theme. A loose `.sbtheme` file wins over a folder with the same id and
logs the ignored folder; loose files must stay version 1.

At startup, before loading, the service also cleans up interrupted work: if the
themes folder is missing, it restores the newest `.themes-before-*` backup by
modification time (alphabetical tie-break); once the themes folder exists it
removes old `.themes-before-*` backups and `.themes-restore-*` and
`.themes-failed-*` staging folders; and it restores or removes
`.theme-upgrade-*` temporary files per primary/backup slot so an interrupted
loose-to-folder upgrade does not leave a broken slot. Stale theme write
temporary files are removed too. After a failed library update, main stops and
starts the theme service again so later theme actions keep working.

Import accepts older version 1 files, older version 2 files without snippets,
complete version 2 `.sbtheme` files (colours, `css`, `id` and `snippets`), and a
version 2 theme folder with `theme.json` (and optional `theme.css`).
`inspectImport(filePath)` reads and validates a file without writing and reports
a clash by custom theme name (case-insensitive) or source `user-...` id.
`importTheme(filePath, { resolution })` stores the canonical theme under a free
`user-...` id, or applies `resolution: 'replace'` to the existing clashing theme
or `resolution: 'copy'` to add a free copy such as `Harbor (2)`. Imported
snippets are written as loose `.css` files linked to the target theme id with
their imported `enabled` (`Use my CSS`) state; replace removes snippets that are
not in the file. All validation, snippet count/size checks, combined 5 MB check
and conflict checks finish before writing; a failure restores the previous
snippets and theme files. Other file extensions, invalid folder layouts,
invalid CSS or snippets, too many snippets, and file, count or total-size limit
violations are rejected with a clear English message and write nothing.
`exportTheme(id, targetPath)` runs in the same queue and writes one complete
version 2 `.sbtheme` file using `serializeThemeFile` with `id`, optional `css`
and `snippets`; older files keep importing through the same parser.

## Theme file format version 2 (folder themes, Step 12)

A version 2 custom theme is a folder `userData/themes/<user-id>/` with
`theme.json` and an optional `theme.css`. `theme.json` has the same fields as
version 1 (`format`, `version`, `name`, `description`, `base`, optional
`accentFrom`, `tokens`) with `"version": 2`; it never carries a `css` field.
The 71 colour tokens, required core tokens, colour forms, name/description
rules and 64 KB document limit are the same as version 1.

Existing loose `.sbtheme` files keep loading, saving, backing up and importing
as version 1. Nothing is migrated automatically, newly saved version 1 themes
stay loose version 1 files, and a downgrade to an older Sidetone still reads and
writes those v1 files unchanged. Exporting any theme now writes a complete
version 2 `.sbtheme` file (see `Complete theme files (Step 18)`); older version
1 exports still import as loose version 1 themes. Version 2 themes are ignored
by older versions but do not affect v1 files.

- **`theme.css` rules:** optional file in the same folder. It is validated by
the shared snippet validator in `src/shared/theme-css.ts` (`validateThemeCss`,
`normalizeThemeCssText`): only `:root { --token: value; }` blocks with known
colour tokens and `/* comments */`, at most 64 KB, CRLF normalised to LF. There is
no second validator implementation. Invalid CSS on load logs an English reason
and the theme falls back to the colours from `theme.json` (valid
`theme.css.bak` is used when available); invalid CSS on save or import is
refused with an English explanation and changes/writes nothing.
- **Saving:** saving a folder theme's colours, name or accent keeps its
`theme.css`; an editor v1-shaped document saved to an existing folder stays
version 2. `saveTheme(id, doc, { css })` or a portable object with `css` sets
or replaces `theme.css`; `{ css: null }` removes `theme.css` and its backup after
the JSON write succeeds. A new version 2 document (or new theme with CSS)
creates a folder; saving a version 1 document creates or keeps a loose v1 file,
and adding CSS to an existing v1 theme is refused. Saving an existing folder
writes `theme.json.bak` and, when CSS changes, `theme.css.bak` before replacing
primary files.
- **Applying order:** the generated theme token layer runs first, then the
folder theme's `theme.css`, then the user's loose custom CSS snippet layer
(`sidetone-theme-custom-css`), with the app accent carried by the theme tokens
or accent copy and the Default (dark) fallback remaining last. The theme editor
preview appends `theme.css` after its draft tokens so preview matches the
saved look.
- **Limits and safety:** 64 KB per `theme.json` or version 1 file, 64 KB per
`theme.css`, 64 KB per CSS snippet, at most 20 snippets per theme, 200 custom
themes and 5 MB total including all `.bak` files and loose snippets (a
folder's managed size is `theme.json` + `theme.css` + their backups). A folder
with only `theme.json.bak` still loads and recovers from that backup. Import
name/id clashes are resolved by Replace existing theme or Add as a copy instead
of content-based duplicate rejection; a legacy clash without a chosen
resolution also gets a free copy name, not only a new id. Folder writes,
including a loose-to-folder upgrade over an ignored same-id folder, clear
stale managed files, clean up temporary files and restore the old state when a
later write fails. At startup, the service cleans up interrupted restores,
upgrades and temporary files as described under `Storage and main-process
service`.
- **Import and export:** every export is a complete portable version 2
`.sbtheme` JSON with `"version": 2`, the source `id`, an optional top-level
`"css"` field, and an optional `snippets` array of `{ name, css, enabled }`
entries. Importing that file creates a folder theme again with the same
`theme.css` and snippets attached to the target theme id; replace vs copy and
old files without snippets are described under `Complete theme files (Step
18)`. Folders can still be imported through `importTheme(folderPath)`; the file
picker imports the portable `.sbtheme` export.
- **Profiles, backups and delete:** `snapshotThemes` stores `{ id, document }`
for loose v1 themes and `{ id, document, css? }` for version 2 folder themes in
profiles and automatic backups. `parseProfileThemes` validates `css` with the
shared validator and skips an invalid entry with an English reason.
`replaceThemes` stages both loose files and folders, restores both together,
keeps loose snippets for themes in the profile while pruning removed custom
themes, and rolls back both forms. Deleting a custom folder theme removes the
whole folder (JSON, CSS and backups) plus its loose CSS snippets.
- **Tests:** `tests/theme-v2.test.mjs` covers v2 parsing/portable round trips,
CSS validation and fallback, folder backups, atomic save failure, limits,
import/export both forms, deletion with snippets, and mixed folder/loose
profile restore with rollback; `tests/theme-format.test.mjs`,
`tests/theme-service.test.mjs`, `tests/theme-management.test.mjs`,
`tests/theme-editor-ui.test.mjs` and the UI tests cover the v1 and payload
paths.

## Own pad and collection colours (Step 13)

A pad can have an optional own colour and a collection tab can have one too.
Without an own colour the pad or tab uses the theme accent, so old data and
default use look unchanged.

- **Local variables:** `.pad` and `.tab` in `src/styles.css` define
  `--pad-accent: var(--accent)`, `--pad-ink: var(--text)` and
  `--pad-muted: var(--muted)`. With an own colour the inline style sets
  `--pad-accent`, `--pad-ink` and `--pad-muted`; it does not change `--accent`.
  There are no per-pad themes and no per-pad custom CSS.
- **Readable text:** `src/shared/pad-color.ts` mixes the theme `--surface`
  with the own colour at the same 17% tint (pads) or 22% tint (collection tabs)
  that the CSS uses, then moves the theme text and muted colours toward white
  or black until both reach 4.5:1 on the tinted top and `--surface-pad-end`.
  It reuses `contrastRatio` and `CONTRAST_MIN_RATIO` from
  `src/shared/theme-editor.ts`. The tint values are exported as
  `PAD_ACCENT_TINT` (0.17) and `COLLECTION_ACCENT_TINT` (0.22). If no readable
  pair exists, or the active theme tokens cannot be measured as solid colours
  (for example a `color-mix()` override in `theme.css`), the helper returns no
  inline style, so the pad falls back to the plain theme accent and normal
  theme text. `refreshPadColors` recomputes pad and tab inline styles through
  `viewHooks.padColors` whenever the theme layer or custom CSS layer changes,
  including theme previews, accent saves and theme switches.
- **Text on pads:** the name, artist line, metadata and tag pills all use
  `--pad-ink` or `--pad-muted`. Cover art keeps its dark fade over the photo
  and uses the normal theme text colour there. A missing pad keeps its dashed
  border and greyscale icon without dimming the whole pad, so the checked text
  contrast still holds.
- **Data:** a pad's colour stays in `sound.color`, now optional; an empty
  string, missing or invalid value means no own colour. Collection colours
  live in `library.collectionColors` as `{ [collectionName]: '#rrggbb' }`,
  synced to existing collections without regard to case. Renaming or deleting
  a collection moves or drops its colour. New sounds still get a palette
  colour from `buildSound`; there is no migration that removes old colours.
- **Choosing a colour:** the pad context menu has a `Pad colour` row and the
  collection context menu has a `Collection colour` row. Both use the same
  `<input type="color" class="accentInput">` picker as the theme accent, show
  the selected hex value or `Theme colour`, update the pad or tab live, and
  have a `Use theme colour` button that clears the own colour. The sound editor
  keeps its pad colour picker, shows `Theme colour` for an empty value and has
  the same reset button. All labels are English.
- **Profiles, backups and packs:** `profileManifest` and `PackManifest` carry
  `collectionColors` and sounds keep `color`; `library-state.ts` normalizes
  missing or invalid colours to `''` and an old file without collection colours
  gets `{}`. A `.sbpack` export carries the colours of the exported collections
  and its sounds; import keeps the colours for new collections and fills in
  missing ones in keep mode. Automatic backup fingerprints include
  `collectionColors`, and `library:flushSync` carries them on window close.
  `library:setCollectionColors` persists changes through the normal library
  store.
- **Deck stays fixed:** deck tiles use a fixed `#7c5cff` when a sound has no
  own colour and never read the pad contrast variables; with an own sound
  colour the existing fixed deck tile colour path is unchanged.
- **Theme card swatches:** `src/shared/theme-swatches.ts` overlays the
  validated `:root` colour declarations from a theme's `theme.css` on its
  `theme.json` tokens for the five card swatches and substitutes `var()` for
  the swatch preview. `electron/theme-selection.ts` uses it in
  `listThemeSummaries`, so the card preview matches what the theme applies.
  Themes without `theme.css` keep their exact token swatches.
- **Tests:** `tests/pad-colors.test.mjs` covers normalization, 4.5:1 contrast
  on the real tinted background for bright and dark colours on Dark and Light,
  theme.css swatches, menu picker/reset, collection rename cleanup, flush to
  `library:setCollectionColors`, the editor reset, and theme switching that
  recomputes ink and falls back when theme tokens cannot be measured. Pack, profile and library IPC tests cover old files
  without colours and round trips through packs, profiles and `flushSync`.

## Complete theme files (Step 18)

The Themes panel Import and Export actions share one complete `.sbtheme` file
in existing format `sidetone-theme`, version 2. Older version 1 files and older
version 2 files without `id` or `snippets` stay valid and still import.

A complete export from theme `user-harbor` looks like this (illustrative; a
real export contains the stored colour tokens, and `css` or `snippets` are
omitted when empty):

```json
{
  "format": "sidetone-theme",
  "version": 2,
  "name": "Harbor",
  "description": "Harbour dusk colours.",
  "base": "dark",
  "id": "user-harbor",
  "tokens": { "--bg": "#101418", "--accent": "#d97757" },
  "css": ":root {\n  --accent: #123456;\n}\n",
  "snippets": [
    { "name": "Neon Glow", "css": ":root { --ok: #00aa88; }", "enabled": true },
    { "name": "Quiet Glow", "css": ":root { --warn: #ffaa00; }", "enabled": false },
    { "name": "Button glow", "css": ".buttons { border-radius: 12px; }", "enabled": false }
  ]
}
```

- **Export contents:** one export contains all colour tokens of that theme
  (never the three font tokens), optional `accentFrom`, the theme's `theme.css`
  in `css` when present, a top-level `id` with the source theme id (built-in id
  or `user-...`), and every loose CSS snippet of that theme in `snippets`, sorted
  by name. Each snippet has its display `name`, validated `css`, and
  `enabled` boolean. Old files with optional `element` still import: their
  declarations are converted to the matching `.<element>` rule and exported in
  the new syntax without `element`. `enabled` is the snippet's `Use my CSS` state; there is no
  second stored flag. Snippets of other themes and built-in or base-theme
  snippets of the receiver are never included or changed. Exports always write
  one version 2 file, including for built-in and loose version 1 source themes.
- **Import with a new name:** when no custom theme has the same name
  (case-insensitive) or source `user-...` id, the file imports directly with no
  choice dialog under a new free `user-...` id. Version 1 files store as loose
  `.sbtheme` files; version 2 files store as version 2 folders with `theme.css`.
  Imported snippets are written as loose `.css` files whose metadata header
  links them to the imported target theme id, not to the receiver's built-in or
  base theme. Their `enabled` state is preserved, so an off snippet stays off
  and an on snippet stays on exactly as exported. Built-in theme ids and names
  are not replaceable clashes; importing a built-in export creates or copies a
  custom theme.
- **Name or id clash:** the import dialog asks `Replace existing theme` or
  `Add as a copy` (and `Cancel` imports nothing). `Replace existing theme`
  updates the existing theme in place: colours, name, description, `theme.css`,
  imported snippets with their on/off state, and removes snippets for that
  theme that are not in the file (including when the file has no snippets). It
  keeps the existing theme id, and replaces a version 1 loose theme with a
  version 2 folder when the imported file needs one. `Add as a copy` leaves the
  existing theme, its files and its snippets untouched, creates a new free
  `user-...` id and a free name such as `Harbor (2)` (then `Harbor (3)`), and
  attaches the imported snippets to the new id. A same-id clash with a different
  file name also asks; replace updates the name to the file's name, copy uses
  the free name.
- **Confirmation and UI text:** after a successful import the status line and
  toast name the imported theme and snippet count, for example
  `Theme "Harbor" imported with 2 snippets.` for a new or copied theme and
  `Theme "Harbor" replaced with 2 snippets.` for a replacement. The conflict
  dialog, buttons, warning, status and errors are all English. Replacing the
  active theme reapplies the new colour tokens, `theme.css` and custom CSS
  snippets immediately and reloads the snippet panel (an unsaved active CSS
  draft first offers Save, Discard or Cancel); Cancel clears the pending import
  in the main process so an old choice cannot be applied later.
- **Atomicity:** validation, conflict checks, snippet planning (names, count,
  64 KB per snippet), and the combined 5 MB limit for themes, `.bak` backups and
  loose snippets happen before any write. Snippet files are staged and written
  first; if the theme write then fails, the new snippets are removed and the
  old snippets are restored from their exact bytes. A failed theme write also
  restores the old theme files, backups and loaded state. When a snippet write
  fails, the old snippets and the existing theme stay exactly as they were and
  temporary files are removed. Invalid files and limit failures write nothing.
- **Limits:** 64 KB per snippet CSS, at most 20 snippets per theme, 64 KB per
  `theme.json` or version 1 file, 64 KB for `theme.css`, 200 custom themes, and
  5 MB total for stored themes, backups and snippets together. A complete
  portable `.sbtheme` file may be at most 8,740,864 bytes (about 8.3 MiB), which
  leaves room for a 64 KB theme JSON, 64 KB `theme.css` and 20 snippets of 64 KB
  each with JSON escaping and metadata; bigger files are refused before parsing.
  The profile preview warning and the restore check both count theme files,
  backups and CSS snippets. Clear English errors name the limit; for example too many snippets reports the 20-snippet
  limit, an oversized snippet reports the 64 KB limit (or the configured
  `maxBytes` value), and storage overflow reports the 5 MB total including
  backups and CSS snippets. Custom CSS validation rejects unknown bare words
  inside colour functions such as `rgb(foo)`, while allowing colour keywords,
  hex colours and relative colour syntax.
- **Code and tests:** the format fields and validation live in
  `src/shared/theme-format.ts` (`ThemePortableSnippet`, `parseThemePortableText`,
  `serializeThemeFile`, `freeThemeCopyName` for free copy names), complete
  import/export, conflict resolution and atomic snippet handling in
  `electron/theme-service.ts` (`importThemeOutcome` reports the chosen action and
  snippet count), English error translation and active-theme refresh in
  `electron/theme-management.ts`, IPC and preload in `electron/ipc-themes.ts` and
  `electron/preload.ts`, and the conflict dialog in `src/index.html` and
  `src/renderer-theme-manage.ts`. `tests/theme-complete-file.test.mjs` covers
  the complete round trip (colours, `theme.css`, snippets, on/off state and
  `Use my CSS` state), built-in state independence, old files without snippets,
  replace cleanup and version 1 upgrade, add-as-copy free id/name, atomic
  failure with byte-for-byte rollback, the limits, and a full theme with 20
  snippets of exactly 64 KB with escaped newlines round-tripping export and
  import; UI and IPC tests cover the conflict dialog, active-theme refresh,
  the cancellation of a pending import and pending import resolution.
