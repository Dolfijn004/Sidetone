# Sidetone theming and design tokens

This is the developer reference for colours and fonts in Sidetone's app CSS
(`src/styles.css`). It fixes the token rule, the Default token block and the
steps for adding a colour or font.

Step 1 puts every colour and font behind tokens without changing the visible
Default theme. Step 2 adds the built-in Light theme, the Appearance choice in
Settings, and the reset routes before custom themes. The accent picker and pad
colours come in later steps.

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
   - The colour per sound stays an inline `--accent` value in
     `src/renderer-library.ts` (set in the pad style), as chosen for Step 1.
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

Settings → Appearance offers one fixed theme: Dark (Default) or Light. The choice
is stored as `settings.themeId` and never follows the operating system theme.
Built-in ids `dark` and `light` are reserved; later user themes start with
`user-`.

The active theme is written to a generated `<style id="sidetone-theme-tokens">`
layer on `:root`. The generated layer sets the same tokens as the Default block
and `color-scheme` (`dark` or `light`). Preload reads the active theme from the
main process synchronously, and `src/theme-boot.js` (a blocking script after
`styles.css` in `<head>`) writes that layer before the first paint. The main
process also sets the window background to the active theme `--bg`.

An unknown or broken `themeId` falls back to Default (dark), logs a `[theme]`
message, and lets the app start. A missing `themeId` from an older library starts
on Default without a warning.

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

`tests/themes.test.mjs` checks both built-in themes: normal text is at least
4.5:1 against its surface, and the focus ring and deck focus outline are at
least 3:1 against the surfaces where the plan requires them. Light `--line` is
also at least 3:1 against the main surfaces. The fixed deck drawing in
`src/deck.ts` stays unchanged.

### Reset routes

Two routes return the appearance to Default (Dark) without opening Settings:

- **Reset appearance** in the system tray menu.
- The start option `--reset-theme`, which resets the saved theme and starts the
  app. If the app is already running, the second launch sends the same reset to
  the running window.

The main process writes the Default theme to `library.json`, logs a `[theme]`
line, updates the tray menu and tells the renderer through `settings:changed`.
The Settings choice saves through `library:patchSettings`. A full profile restore
re-applies the restored theme immediately.
