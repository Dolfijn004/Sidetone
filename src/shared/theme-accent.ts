/**
 * Accent derivation for custom accent copies.
 *
 * A chosen accent is applied to a copy of a theme. The accent fill stays the
 * colour the user picked; every token that sits on or beside it is derived so
 * text, focus rings and active states stay readable on the theme's surfaces.
 */
import { COLOR_TOKENS } from './themes.js';
import { normalizeThemeColor } from './theme-format.js';

export const ACCENT_DERIVED_TOKENS = [
  '--accent',
  '--accent-soft',
  '--accent-text',
  '--on-accent',
  '--accent-hover',
  '--accent-text-bright',
  '--focus-ring',
  '--deck-focus',
  '--deck-nav',
  '--deck-menu-hover',
] as const;

export const ACCENT_COPY_NAME_MAX = 60;

export type ThemeAccentErrorCode =
  | 'INVALID_ACCENT'
  | 'UNREADABLE_ACCENT'
  | 'NO_ORIGINAL_ACCENT'
  | 'ACCENT_LOCKED_BY_CSS';

export class ThemeAccentError extends Error {
  readonly code: ThemeAccentErrorCode;

  constructor(code: ThemeAccentErrorCode, message: string) {
    super(message);
    this.name = 'ThemeAccentError';
    this.code = code;
  }
}

type Rgb = { r: number; g: number; b: number };
type Rgba = Rgb & { a: number };

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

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

function clampChannel(channel: number): number {
  return Math.max(0, Math.min(255, Math.round(channel)));
}

function roundColor(color: Rgb): Rgba {
  return { r: clampChannel(color.r), g: clampChannel(color.g), b: clampChannel(color.b), a: 1 };
}

function toHex(color: Rgb): string {
  const part = (channel: number): string => clampChannel(channel).toString(16).padStart(2, '0');
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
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

function mixColors(a: Rgb, b: Rgb, t: number): Rgba {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: 1,
  };
}

function luminance(color: Rgb): number {
  const channels = [color.r, color.g, color.b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(fg: Rgba, bg: Rgba): number {
  const solidBg: Rgba = { r: bg.r, g: bg.g, b: bg.b, a: 1 };
  const safeFg: Rgba = { r: fg.r, g: fg.g, b: fg.b, a: fg.a ?? 1 };
  const solidFg = composite(safeFg, solidBg);
  const a = luminance(solidFg);
  const b = luminance(solidBg);
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

function requireColor(value: string | undefined, label: string): Rgba {
  const parsed = value ? parseColor(value) : null;
  if (!parsed) {
    throw new ThemeAccentError(
      'UNREADABLE_ACCENT',
      `The theme token ${label} is not a readable colour, so an accent cannot be derived.`,
    );
  }
  return parsed;
}

/** Canonical opaque #rrggbb accent, or a clear error for the caller. */
export function normalizeAccentColor(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ThemeAccentError('INVALID_ACCENT', 'Choose an accent colour such as #6f4bf0.');
  }
  const normalized = normalizeThemeColor(value);
  const color = normalized ? parseColor(normalized) : null;
  if (!color) {
    throw new ThemeAccentError('INVALID_ACCENT', 'Accent must be a colour such as #6f4bf0.');
  }
  if (color.a < 1) {
    throw new ThemeAccentError('INVALID_ACCENT', 'Accent must be fully opaque. Choose a solid #rrggbb colour.');
  }
  return toHex(color);
}

/** Return #rrggbb for an opaque colour, or null when the colour has alpha. */
export function opaqueColorToHex(value: string | undefined): string | null {
  const color = value ? parseColor(value) : null;
  if (!color || color.a < 1) return null;
  return toHex(color);
}

function ensureReadable(
  start: Rgb,
  toward: Rgb,
  backgrounds: Rgba[],
  minRatio: number,
  message: string,
): string {
  const passes = (candidate: Rgb): boolean => {
    const rounded = roundColor(candidate);
    return backgrounds.every((background) => contrast(rounded, background) >= minRatio);
  };
  if (passes(start)) return toHex(start);
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixColors(start, toward, step / 100);
    if (passes(candidate)) return toHex(candidate);
  }
  const other = luminance(toward) > 0.5 ? BLACK : WHITE;
  if (passes(other)) return toHex(other);
  throw new ThemeAccentError('UNREADABLE_ACCENT', message);
}

function deriveDeckNav(
  accent: Rgba,
  accentHex: string,
  tokens: Record<string, string>,
  onAccent: Rgba,
): string {
  const deckInk = parseColor(tokens['--deck-ink'] ?? '') ?? WHITE;
  const deckBoard = parseColor(tokens['--deck-board'] ?? '') ?? BLACK;
  const passes = (candidate: Rgb): boolean => {
    const solid = roundColor(candidate);
    const top = roundColor(mixColors(candidate, deckInk, 0.08));
    const bottom = roundColor(mixColors(candidate, deckBoard, 0.28));
    return contrast(onAccent, solid) >= 4.5 && contrast(onAccent, top) >= 4.5 && contrast(onAccent, bottom) >= 4.5;
  };
  if (passes(accent)) return accentHex;
  const toward = luminance(onAccent) > 0.5 ? BLACK : WHITE;
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixColors(accent, toward, step / 100);
    if (passes(candidate)) return toHex(candidate);
  }
  const other = luminance(toward) > 0.5 ? BLACK : WHITE;
  if (passes(other)) return toHex(other);
  throw new ThemeAccentError(
    'UNREADABLE_ACCENT',
    'This accent cannot stay readable on the deck colours. Pick a different accent colour.',
  );
}

/**
 * Apply an accent to a full colour token set and derive the matching soft,
 * text, hover, focus and deck tokens. The input map is not changed.
 */
export function deriveAccentTokens(tokens: Record<string, string>, accentInput: unknown): Record<string, string> {
  const accentHex = normalizeAccentColor(accentInput);
  const accent = requireColor(accentHex, '--accent') as Rgba;
  const surface = requireColor(tokens['--surface'] ?? tokens['--bg'], '--surface');
  const towardText = contrast(WHITE, surface) >= contrast(BLACK, surface) ? WHITE : BLACK;

  const onAccentRgba = contrast(WHITE, accent) >= contrast(BLACK, accent) ? WHITE : BLACK;
  const onAccent = toHex(onAccentRgba);
  if (contrast(onAccentRgba, accent) < 4.5) {
    throw new ThemeAccentError('UNREADABLE_ACCENT', 'This accent is too close to both black and white to carry readable text.');
  }

  const lightSurface = luminance(surface) > 0.35;
  // Round before contrast checks: the token is stored as #rrggbb, so the
  // readability check must use the same rounded colour that the app applies.
  const accentSoft = roundColor(mixColors(surface, accent, lightSurface ? 0.14 : 0.18));

  const textBackgrounds = ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3'].map((token) =>
    requireColor(tokens[token] ?? tokens['--surface'], token),
  );
  const accentText = ensureReadable(
    accent,
    towardText,
    [...textBackgrounds, accentSoft],
    4.5,
    'This accent cannot carry readable text on the theme surfaces. Pick a different accent colour.',
  );

  const accentTextRgba = requireColor(accentText, '--accent-text');
  const brightStart = mixColors(accentTextRgba, towardText, 0.2);
  const brightBackgrounds = ['--surface', '--surface-2', '--surface-3'].map((token) =>
    requireColor(tokens[token] ?? tokens['--surface'], token),
  );
  const accentTextBright = ensureReadable(
    brightStart,
    towardText,
    brightBackgrounds,
    4.5,
    'This accent cannot carry readable bright text on the theme surfaces. Pick a different accent colour.',
  );

  const awayFromText = luminance(onAccentRgba) > 0.5 ? BLACK : WHITE;
  let accentHover = accentHex;
  for (const option of [
    mixColors(accent, awayFromText, 0.14),
    mixColors(accent, onAccentRgba, 0.14),
  ]) {
    const candidate = toHex(option);
    if (candidate === accentHex) continue;
    if (contrast(roundColor(option), onAccentRgba) >= 4.5) {
      accentHover = candidate;
      break;
    }
  }

  const focusStart = mixColors(accent, towardText, 0.3);
  const focusRing = ensureReadable(
    focusStart,
    towardText,
    textBackgrounds,
    3,
    'This accent cannot give a readable focus ring on the theme surfaces. Pick a different accent colour.',
  );

  const deckPanel = requireColor(tokens['--deck-panel'] ?? tokens['--surface'], '--deck-panel');
  const towardDeck = contrast(WHITE, deckPanel) >= contrast(BLACK, deckPanel) ? WHITE : BLACK;
  const deckFocusStart = mixColors(accent, towardDeck, 0.3);
  const deckFocus = ensureReadable(
    deckFocusStart,
    towardDeck,
    [deckPanel],
    3,
    'This accent cannot give a readable deck focus ring. Pick a different accent colour.',
  );

  const deckNav = deriveDeckNav(accent, accentHex, tokens, onAccentRgba);
  const accentChannel = (channel: number): number => Math.round(channel);
  const deckMenuHover = `rgba(${accentChannel(accent.r)}, ${accentChannel(accent.g)}, ${accentChannel(accent.b)}, 0.18)`;

  return {
    ...tokens,
    '--accent': accentHex,
    '--accent-soft': toHex(accentSoft),
    '--accent-text': accentText,
    '--on-accent': onAccent,
    '--accent-hover': accentHover,
    '--accent-text-bright': accentTextBright,
    '--focus-ring': focusRing,
    '--deck-focus': deckFocus,
    '--deck-nav': deckNav,
    '--deck-menu-hover': deckMenuHover,
  };
}

/** Pick only the colour tokens of a resolved theme, ready for a copy document. */
export function colorTokensFrom(tokens: Record<string, string>): Record<string, string> {
  const colors: Record<string, string> = {};
  for (const token of COLOR_TOKENS) {
    const value = tokens[token];
    if (typeof value === 'string') colors[token] = value;
  }
  return colors;
}

/** A clear copy name such as "Dark custom", unique among the given names. */
export function accentCopyName(sourceName: string, existingNames: Iterable<string>): string {
  const suffix = ' custom';
  const trimmed = sourceName.trim() || 'Theme';
  const base = trimmed.slice(0, ACCENT_COPY_NAME_MAX - suffix.length).trimEnd();
  const taken = new Set([...existingNames].map((name) => name.trim().toLowerCase()));
  let candidate = `${base}${suffix}`;
  let number = 2;
  while (taken.has(candidate.toLowerCase())) {
    const tag = ` ${number}`;
    const room = ACCENT_COPY_NAME_MAX - suffix.length - tag.length;
    candidate = `${base.slice(0, room).trimEnd()}${suffix}${tag}`;
    number += 1;
  }
  return candidate;
}
