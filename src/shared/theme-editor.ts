/**
 * Theme editor helpers shared by main and the Themes page colour editor.
 *
 * The editor changes all 71 Sidetone colour tokens in seven clear groups.
 * Missing or untouched optional tokens inherit from the base built-in theme.
 */
import { COLOR_TOKENS, CORE_COLOR_TOKENS } from './themes.js';
import { normalizeThemeColor } from './theme-format.js';

export type ThemeEditorToken = {
  token: string;
  label: string;
};

export type ThemeEditorGroup = {
  id: string;
  label: string;
  tokens: ThemeEditorToken[];
};

export const THEME_EDITOR_GROUPS: readonly ThemeEditorGroup[] = [
  {
    id: 'core',
    label: 'Core colours',
    tokens: [
      { token: '--bg', label: 'Background' },
      { token: '--sidebar', label: 'Sidebar' },
      { token: '--surface', label: 'Surface' },
      { token: '--surface-2', label: 'Surface 2' },
      { token: '--surface-3', label: 'Surface 3' },
      { token: '--text', label: 'Text' },
      { token: '--muted', label: 'Muted' },
      { token: '--line', label: 'Line' },
      { token: '--accent', label: 'Accent' },
      { token: '--accent-soft', label: 'Soft accent' },
      { token: '--accent-text', label: 'Accent text' },
      { token: '--danger', label: 'Danger' },
      { token: '--danger-soft', label: 'Soft danger' },
      { token: '--ok', label: 'OK' },
      { token: '--ok-soft', label: 'Soft OK' },
      { token: '--warn', label: 'Warning' },
    ],
  },
  {
    id: 'surfaces',
    label: 'Surfaces & lines',
    tokens: [
      { token: '--surface-raised', label: 'Surface raised' },
      { token: '--surface-hover', label: 'Surface hover' },
      { token: '--surface-emoji', label: 'Surface emoji' },
      { token: '--surface-keycap', label: 'Surface keycap' },
      { token: '--surface-window', label: 'Surface window' },
      { token: '--scrollbar-thumb', label: 'Scrollbar thumb' },
      { token: '--scrollbar-thumb-hover', label: 'Scrollbar thumb hover' },
      { token: '--cover-fade', label: 'Cover fade' },
    ],
  },
  {
    id: 'text',
    label: 'Text & icons',
    tokens: [
      { token: '--text-soft', label: 'Soft text' },
      { token: '--text-dim', label: 'Dim text' },
      { token: '--text-faint', label: 'Faint text' },
      { token: '--text-quiet', label: 'Quiet text' },
      { token: '--text-bright', label: 'Bright text' },
      { token: '--text-icon', label: 'Icon text' },
      { token: '--icon-hover', label: 'Icon hover' },
      { token: '--accent-text-bright', label: 'Bright accent text' },
      { token: '--on-accent', label: 'On accent' },
    ],
  },
  {
    id: 'feedback',
    label: 'Feedback',
    tokens: [
      { token: '--accent-hover', label: 'Accent hover' },
      { token: '--focus-ring', label: 'Focus ring' },
      { token: '--danger-strong', label: 'Strong danger' },
      { token: '--danger-text', label: 'Danger text' },
      { token: '--danger-text-muted', label: 'Muted danger text' },
      { token: '--danger-text-soft', label: 'Soft danger text' },
      { token: '--danger-text-bright', label: 'Bright danger text' },
      { token: '--danger-text-light', label: 'Light danger text' },
      { token: '--warn-text', label: 'Warning text' },
      { token: '--warn-text-soft', label: 'Soft warning text' },
    ],
  },
  {
    id: 'deck',
    label: 'Deck',
    tokens: [
      { token: '--deck-nav', label: 'Deck navigation' },
      { token: '--deck-folder', label: 'Deck folder' },
      { token: '--deck-play', label: 'Deck play' },
      { token: '--deck-mat', label: 'Deck mat' },
      { token: '--deck-board', label: 'Deck board' },
      { token: '--deck-board-top', label: 'Deck board top' },
      { token: '--deck-key', label: 'Deck key' },
      { token: '--deck-key-top', label: 'Deck key top' },
      { token: '--deck-panel', label: 'Deck panel' },
      { token: '--deck-panel-edge', label: 'Deck panel edge' },
      { token: '--deck-rim', label: 'Deck rim' },
      { token: '--deck-hairline', label: 'Deck hairline' },
      { token: '--deck-ink', label: 'Deck ink' },
      { token: '--deck-ink-soft', label: 'Soft deck ink' },
      { token: '--deck-on-folder', label: 'Deck on folder' },
      { token: '--deck-hint', label: 'Deck hint' },
      { token: '--deck-focus', label: 'Deck focus' },
      { token: '--deck-danger', label: 'Deck danger' },
      { token: '--deck-menu-hover', label: 'Deck menu hover' },
    ],
  },
  {
    id: 'pads',
    label: 'Pads & collection',
    tokens: [
      { token: '--surface-pad-end', label: 'Pad end surface' },
      { token: '--surface-meter', label: 'Meter surface' },
      { token: '--favorite', label: 'Favorite icon' },
      { token: '--favorite-glow', label: 'Favorite glow' },
    ],
  },
  {
    id: 'effects',
    label: 'Effects & shadows',
    tokens: [
      { token: '--shadow-tint', label: 'Shadow tint' },
      { token: '--cover-art-bg', label: 'Cover art background' },
      { token: '--drop-backdrop', label: 'Drop backdrop' },
      { token: '--dialog-backdrop', label: 'Dialog backdrop' },
      { token: '--ambient-glow', label: 'Ambient glow' },
    ],
  },
];

export const THEME_EDITOR_TOKEN_LABELS: Record<string, string> = Object.fromEntries(
  THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => [entry.token, entry.label])),
);

const LISTED_TOKENS = THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => entry.token));
if (
  LISTED_TOKENS.length !== COLOR_TOKENS.length ||
  new Set(LISTED_TOKENS).size !== COLOR_TOKENS.length ||
  COLOR_TOKENS.some((token) => !LISTED_TOKENS.includes(token))
) {
  throw new Error('The theme editor groups must cover all 71 colour tokens exactly once.');
}
if (CORE_COLOR_TOKENS.some((token) => !LISTED_TOKENS.includes(token))) {
  throw new Error('The theme editor groups must cover all 16 core colour tokens.');
}

/** Accent choices shown as swatches in the preview card. */
export const THEME_EDITOR_ACCENT_SWATCHES: readonly { hex: string; label: string }[] = [
  { hex: '#2bb39a', label: 'Teal' },
  { hex: '#6f4bf0', label: 'Purple' },
  { hex: '#d97757', label: 'Orange' },
  { hex: '#3f8cff', label: 'Blue' },
  { hex: '#e35d75', label: 'Rose' },
  { hex: '#8d97ab', label: 'Grey' },
];

/**
 * Contrast warning threshold for normal text in custom themes. Text around
 * 2.5:1 still reads fine, so only truly poor contrast warns.
 */
export const CONTRAST_WARNING_RATIO = 2;

/** Readability target for the pad ink chooser; this is not a warning. */
export const CONTRAST_MIN_RATIO = 4.5;

type Rgb = { r: number; g: number; b: number };
type Rgba = Rgb & { a: number };

function parseColor(value: string): Rgba | null {
  const normalized = normalizeThemeColor(value);
  if (!normalized) return null;
  if (normalized.startsWith('#')) {
    const hex = normalized.slice(1);
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([0-9.]+))?\)$/.exec(normalized);
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  };
}

function composite(foreground: Rgba, background: Rgb): Rgb {
  if (foreground.a >= 1) return foreground;
  const t = foreground.a;
  return {
    r: foreground.r * t + background.r * (1 - t),
    g: foreground.g * t + background.g * (1 - t),
    b: foreground.b * t + background.b * (1 - t),
  };
}

function luminance(color: Rgb): number {
  const channels = [color.r, color.g, color.b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function rgbToHex(color: Rgb): string {
  const part = (channel: number): string =>
    Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0');
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

function rgbaToHex(color: Rgba): string {
  const alpha = Math.round(Math.max(0, Math.min(1, color.a)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${rgbToHex(color)}${alpha}`;
}

/**
 * Editor value for any colour token: lowercase #rrggbb for opaque colours and
 * #rrggbbaa for translucent colours, so all 71 tokens keep their alpha.
 */
export function editorValueHex(value: unknown, fallback = '#000000'): string {
  if (typeof value !== 'string') return fallback;
  const parsed = parseColor(value);
  if (!parsed) return fallback;
  return parsed.a < 1 ? rgbaToHex(parsed) : rgbToHex(parsed);
}

/** Opaque #rrggbb for a native colour input, compositing alpha over a surface. */
export function editorPickerHex(value: unknown, under: unknown = '#000000'): string {
  const fallback = normalizeEditorHex(under)?.slice(0, 7) ?? '#000000';
  if (typeof value !== 'string') return fallback;
  const parsed = parseColor(value);
  if (!parsed) return fallback;
  if (parsed.a >= 1) return rgbToHex(parsed);
  const parsedUnder = typeof under === 'string' ? parseColor(under) : null;
  const solidUnder = parsedUnder
    ? composite(parsedUnder, { r: 255, g: 255, b: 255 })
    : { r: 0, g: 0, b: 0 };
  return rgbToHex(composite(parsed, solidUnder));
}

/** WCAG contrast ratio between a foreground and background colour, or null for an invalid colour. */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg) return null;
  const solidBg = composite(bg, { r: 255, g: 255, b: 255 });
  const solidFg = composite(fg, solidBg);
  const a = luminance(solidFg);
  const b = luminance(solidBg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export type ThemeContrastWarningOptions = {
  /** Built-in themes are designed by us and do not show the contrast warning. */
  builtIn?: boolean;
  /**
   * True when the user changes a built-in's colours, in the editor or through
   * user CSS overrides. It then warns like a custom copy.
   */
  edited?: boolean;
};

/**
 * English warning when text on the accent surface is below 2:1; saving stays
 * possible. Our built-in designs never warn unless the user edits them.
 */
export function themeContrastWarning(
  tokens: Record<string, string>,
  options: ThemeContrastWarningOptions = {},
): string | null {
  if (options.builtIn && !options.edited) return null;
  const ratio = contrastRatio(tokens['--on-accent'] ?? '', tokens['--accent'] ?? '');
  if (ratio === null || ratio >= CONTRAST_WARNING_RATIO) return null;
  return `Contrast warning: text on the accent colour has ${ratio.toFixed(2)}:1 contrast. Aim for at least ${CONTRAST_WARNING_RATIO}:1. You can still save.`;
}

/** Canonical lowercase #rrggbb or #rrggbbaa for the editor, or null for an invalid value. */
export function normalizeEditorHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** Convert any opaque stored colour to #rrggbb for the colour input; fall back when it has alpha. */
export function editorColorHex(value: string, fallback: string): string {
  const parsed = parseColor(value);
  if (!parsed || parsed.a < 1) return fallback;
  return rgbToHex(parsed);
}
