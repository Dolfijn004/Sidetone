# Sidetone theming and design tokens

This is the developer reference for colours and fonts in Sidetone's app CSS
(`src/styles.css`). It fixes the token rule, the Default token block and the
steps for adding a colour or font.

Step 1 puts every colour and font behind tokens without changing the visible
Default theme. Theme choices, the accent picker, custom themes and pad colours
come in later steps.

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

The Default `:root` block has 73 tokens: 35 colour tokens that were already in
the app (16 core and 19 deck), 35 semantic colour tokens added in Step 1 and 3
font tokens.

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
