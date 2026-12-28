/**
 * Validated theme colour parsing and WCAG luminance primitives.
 *
 * Stored theme colours are plain #rrggbb, #rrggbbaa, rgb() or rgba() values.
 * Accent derivation and the theme editor share these primitives but keep their
 * own contrast wrappers because they treat a translucent background differently.
 */
import { normalizeThemeColor } from './theme-format.js';

export type Rgb = { r: number; g: number; b: number };
export type Rgba = Rgb & { a: number };

/** Parse a stored theme colour to channels, or null when it is not a plain colour. */
export function parseColor(value: string): Rgba | null {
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

/** Composite a foreground over a background using the foreground alpha. */
export function composite(foreground: Rgba, background: Rgb): Rgb {
  if (foreground.a >= 1) return foreground;
  const t = foreground.a;
  return {
    r: foreground.r * t + background.r * (1 - t),
    g: foreground.g * t + background.g * (1 - t),
    b: foreground.b * t + background.b * (1 - t),
  };
}

/** Relative luminance for sRGB channels in the 0-255 range. */
export function luminance(color: Rgb): number {
  const channels = [color.r, color.g, color.b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
