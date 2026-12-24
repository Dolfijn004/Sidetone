/**
 * Theme editor helpers shared by main and the Settings → Appearance dialog.
 *
 * The editor changes the 16 required core colour tokens in five clear groups.
 * Every other colour token inherits from the base built-in theme as before.
 */
import { CORE_COLOR_TOKENS } from './themes.js';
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
    id: 'background',
    label: 'Background',
    tokens: [
      { token: '--bg', label: 'Background' },
      { token: '--sidebar', label: 'Sidebar' },
    ],
  },
  {
    id: 'panels',
    label: 'Panels',
    tokens: [
      { token: '--surface', label: 'Surface' },
      { token: '--surface-2', label: 'Raised surface' },
      { token: '--surface-3', label: 'Highest surface' },
    ],
  },
  {
    id: 'text',
    label: 'Text',
    tokens: [
      { token: '--text', label: 'Main text' },
      { token: '--muted', label: 'Muted text' },
    ],
  },
  {
    id: 'accent',
    label: 'Accent',
    tokens: [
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
    id: 'borders',
    label: 'Borders',
    tokens: [{ token: '--line', label: 'Borders' }],
  },
];

export const THEME_EDITOR_TOKEN_LABELS: Record<string, string> = Object.fromEntries(
  THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => [entry.token, entry.label])),
);

const COVERED_TOKENS = new Set(THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => entry.token)));
if (CORE_COLOR_TOKENS.some((token) => !COVERED_TOKENS.has(token))) {
  throw new Error('The theme editor groups must cover all 16 core colour tokens.');
}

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

/** English warning when text on the accent surface is below 4.5:1; saving stays possible. */
export function themeContrastWarning(tokens: Record<string, string>): string | null {
  const ratio = contrastRatio(tokens['--on-accent'] ?? '', tokens['--accent'] ?? '');
  if (ratio === null || ratio >= CONTRAST_MIN_RATIO) return null;
  return `Contrast warning: text on the accent colour has ${ratio.toFixed(2)}:1 contrast. Aim for at least 4.5:1. You can still save.`;
}

/** Canonical lowercase #rrggbb for the editor, or null for an invalid value. */
export function normalizeEditorHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** Convert any opaque stored colour to #rrggbb for the colour input; fall back when it has alpha. */
export function editorColorHex(value: string, fallback: string): string {
  const parsed = parseColor(value);
  if (!parsed || parsed.a < 1) return fallback;
  return rgbToHex(parsed);
}
