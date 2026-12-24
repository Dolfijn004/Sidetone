/**
 * Optional own colours for pads and collections.
 *
 * A pad uses `sound.color` and a collection uses its entry in
 * `library.collectionColors`. Both feed the local `--pad-accent` variable and
 * fall back to `var(--accent)` when no valid colour is stored. The helper below
 * reuses the theme contrast check to pick readable pad text colours.
 */
import { CONTRAST_MIN_RATIO, contrastRatio, editorColorHex } from './theme-editor.js';

export const PAD_ACCENT_FALLBACK = 'var(--accent)';
export const PAD_COLOR_MAX_NAME_LENGTH = 24;
/** Tint of the own colour in the pad background, matching styles.css. */
export const PAD_ACCENT_TINT = 0.17;
/** Tint of the own colour on a collection tab, matching styles.css. */
export const COLLECTION_ACCENT_TINT = 0.22;

export type PadColorTheme = {
  surface: string;
  surfacePadEnd: string;
  text: string;
  muted: string;
  accent: string;
};

export const PAD_FALLBACK_THEME: PadColorTheme = {
  surface: '#171b25',
  surfacePadEnd: '#141823',
  text: '#e9edf6',
  muted: '#8d97ab',
  accent: '#6f4bf0',
};

export type PadAccentVars = {
  '--pad-accent': string;
  '--pad-ink': string;
  '--pad-muted': string;
};

/** Canonical opaque #rrggbb pad or collection colour, or '' when none is stored. */
export function normalizePadColor(value: unknown): string {
  if (typeof value !== 'string') return '';
  return editorColorHex(value, '');
}

/** Clean a stored collection colour map; unknown colours and reserved names are dropped. */
export function normalizeCollectionColors(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const colors: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [rawName, rawColor] of Object.entries(raw as Record<string, unknown>)) {
    const name = typeof rawName === 'string' ? rawName.trim().slice(0, PAD_COLOR_MAX_NAME_LENGTH) : '';
    if (!name || /^(all|favorites)$/i.test(name)) continue;
    const color = normalizePadColor(rawColor);
    if (!color) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    colors[name] = color;
  }
  return colors;
}

/** Keep only colours for collections that exist, matched without regard to case. */
export function syncCollectionColors(scenes: readonly unknown[], raw: unknown): Record<string, string> {
  const parsed = normalizeCollectionColors(raw);
  const byName = new Map(Object.entries(parsed).map(([name, color]) => [name.toLowerCase(), color]));
  const colors: Record<string, string> = {};
  for (const scene of scenes) {
    if (typeof scene !== 'string' || !scene) continue;
    const color = byName.get(scene.toLowerCase());
    if (color) colors[scene] = color;
  }
  return colors;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function channelHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

function mixHex(a: string, b: string, ratio: number): string {
  const left = hexToRgb(a);
  const right = hexToRgb(b);
  const mix = (from: number, to: number): number => from + (to - from) * ratio;
  return `#${channelHex(mix(left.r, right.r))}${channelHex(mix(left.g, right.g))}${channelHex(mix(left.b, right.b))}`;
}

function minimumContrast(color: string, backgrounds: string[]): number {
  let lowest = Number.POSITIVE_INFINITY;
  for (const background of backgrounds) {
    const ratio = contrastRatio(color, background);
    lowest = Math.min(lowest, ratio ?? 0);
  }
  return lowest;
}

/**
 * Start with a theme text colour and move it toward white or black until it
 * reaches 4.5:1 on every pad background. Returns null when no readable ink
 * exists, so the caller can fall back to the plain theme accent.
 */
function readableInk(start: string, backgrounds: string[], minRatio: number): string | null {
  const cleanStart = normalizePadColor(start);
  if (!cleanStart) return null;
  if (backgrounds.every((background) => (contrastRatio(cleanStart, background) ?? 0) >= minRatio)) {
    return cleanStart;
  }
  const lightMin = minimumContrast('#ffffff', backgrounds);
  const darkMin = minimumContrast('#000000', backgrounds);
  const toward = lightMin >= darkMin ? '#ffffff' : '#000000';
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixHex(cleanStart, toward, step / 100);
    if (backgrounds.every((background) => (contrastRatio(candidate, background) ?? 0) >= minRatio)) {
      return candidate;
    }
  }
  const other = toward === '#ffffff' ? '#000000' : '#ffffff';
  if (backgrounds.every((background) => (contrastRatio(other, background) ?? 0) >= minRatio)) {
    return other;
  }
  return null;
}

function safeThemeColor(value: string | undefined, fallback: string): string {
  return normalizePadColor(value) || fallback;
}

/**
 * Local CSS variables for a pad or collection with an own colour. The tint
 * matches the CSS `color-mix` in `styles.css` so the contrast check uses the
 * real background. No own colour returns null: CSS then falls back to
 * `var(--accent)` and the normal theme text colour.
 */
export function padAccentVars(
  colorInput: unknown,
  theme: Partial<PadColorTheme> = {},
  tint = 0.17,
): PadAccentVars | null {
  const accent = normalizePadColor(colorInput);
  if (!accent) return null;
  const surface = safeThemeColor(theme.surface, PAD_FALLBACK_THEME.surface);
  const surfacePadEnd = safeThemeColor(theme.surfacePadEnd, PAD_FALLBACK_THEME.surfacePadEnd);
  const text = safeThemeColor(theme.text, PAD_FALLBACK_THEME.text);
  const muted = safeThemeColor(theme.muted, PAD_FALLBACK_THEME.muted);
  const top = mixHex(surface, accent, tint);
  const backgrounds = [top, surfacePadEnd];
  const ink = readableInk(text, backgrounds, CONTRAST_MIN_RATIO);
  const mutedInk = readableInk(muted, backgrounds, CONTRAST_MIN_RATIO);
  if (!ink || !mutedInk) return null;
  return {
    '--pad-accent': accent,
    '--pad-ink': ink,
    '--pad-muted': mutedInk,
  };
}

/** Inline style text for a pad or collection with an own colour. */
export function padAccentStyle(
  colorInput: unknown,
  theme: Partial<PadColorTheme> = {},
  tint = 0.17,
): string {
  const vars = padAccentVars(colorInput, theme, tint);
  if (!vars) return '';
  return Object.entries(vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
}
