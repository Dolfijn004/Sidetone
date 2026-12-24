/**
 * Sidetone theme files, format version 1 (.sbtheme).
 *
 * Version 1 is one UTF-8 JSON document. A later version 2 may be a folder with
 * theme.json and theme.css. Parsing checks the version first, so existing v1
 * files keep working when a v2 parser is added.
 */
import { COLOR_TOKENS, CORE_COLOR_TOKENS, FONT_TOKENS, getTheme, resolveThemeId } from './themes.js';

export const THEME_FORMAT = 'sidetone-theme';
export const THEME_VERSION = 1;
export const THEME_EXTENSION = 'sbtheme';
export const MAX_THEME_FILE_BYTES = 64 * 1024;
export const MAX_THEMES = 200;
export const MAX_TOTAL_THEME_BYTES = 5 * 1024 * 1024;
export const MAX_THEME_ID_LENGTH = 64;
export const MAX_THEME_NAME_LENGTH = 60;
export const MAX_THEME_DESCRIPTION_LENGTH = 200;
export const USER_THEME_ID_RE = /^user-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type ThemeBase = 'dark' | 'light';

export type ThemeAccentSource = {
  /** The built-in or custom theme this accent copy comes from. */
  themeId: string;
  /** The original accent at copy time, used when the source theme is gone. */
  accent: string;
};

export type ThemeDocumentV1 = {
  format: typeof THEME_FORMAT;
  version: typeof THEME_VERSION;
  name: string;
  description?: string;
  base: ThemeBase;
  /** Present on an accent copy; absent on imported or hand-made themes. */
  accentFrom?: ThemeAccentSource;
  /** Only the colour tokens present in the file; missing optional tokens inherit from base. */
  tokens: Record<string, string>;
};

/** A stored theme with its id, as carried by a private profile or backup. */
export type ThemeDocumentRecord = {
  id: string;
  document: ThemeDocumentV1;
};

export type ThemeFormatErrorCode =
  | 'FILE_TOO_LARGE'
  | 'INVALID_JSON'
  | 'INVALID_THEME'
  | 'INVALID_FIELD'
  | 'UNSUPPORTED_VERSION'
  | 'UNKNOWN_FIELD'
  | 'UNKNOWN_TOKEN'
  | 'MISSING_TOKEN'
  | 'INVALID_COLOR';

export class ThemeFormatError extends Error {
  readonly code: ThemeFormatErrorCode;

  constructor(code: ThemeFormatErrorCode, message: string) {
    super(message);
    this.name = 'ThemeFormatError';
    this.code = code;
  }
}

const ALLOWED_COLOR_TOKENS = new Set(COLOR_TOKENS);
const ALLOWED_TOP_FIELDS = new Set(['format', 'version', 'name', 'description', 'base', 'accentFrom', 'tokens']);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_COLOR_RE = /^rgb\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*\)$/;
const RGBA_COLOR_RE =
  /^rgba\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*(0(?:\.\d+)?|\.\d+|1(?:\.0+)?)\s*\)$/;
const COLOR_FORMS = '#rrggbb, #rrggbbaa, rgb(r, g, b) or rgba(r, g, b, a)';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isByte(value: string, low: number, high: number): boolean {
  const number = Number(value);
  return Number.isInteger(number) && number >= low && number <= high;
}

/** Return a canonical colour, or null when the value is not a plain colour. */
export function normalizeThemeColor(value: string): string | null {
  const trimmed = value.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  const rgb = RGB_COLOR_RE.exec(trimmed);
  if (rgb) {
    if (!isByte(rgb[1], 0, 255) || !isByte(rgb[2], 0, 255) || !isByte(rgb[3], 0, 255)) return null;
    return `rgb(${Number(rgb[1])}, ${Number(rgb[2])}, ${Number(rgb[3])})`;
  }
  const rgba = RGBA_COLOR_RE.exec(trimmed);
  if (rgba) {
    if (!isByte(rgba[1], 0, 255) || !isByte(rgba[2], 0, 255) || !isByte(rgba[3], 0, 255)) return null;
    const alpha = Number(rgba[4]);
    if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) return null;
    return `rgba(${Number(rgba[1])}, ${Number(rgba[2])}, ${Number(rgba[3])}, ${alpha})`;
  }
  return null;
}

function validatePlainText(
  raw: unknown,
  field: 'name' | 'description',
  maxLength: number,
  required: boolean,
): string {
  if (raw === undefined) {
    if (required) throw new ThemeFormatError('INVALID_FIELD', `Theme file is missing "${field}".`);
    return '';
  }
  if (typeof raw !== 'string') {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "${field}" must be a string.`);
  }
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "${field}" must be plain single-line text.`);
  }
  const value = raw.trim();
  if (required && !value) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "${field}" must not be empty.`);
  }
  if (value.length > maxLength) {
    throw new ThemeFormatError(
      'INVALID_FIELD',
      `Theme "${field}" is ${value.length} characters; the maximum is ${maxLength}.`,
    );
  }
  const urlLike =
    /(?:https?|ftp|data|javascript|file|vbscript):|\burl\s*\(|(?:^|[\s(])(?:www\.|\/\/)|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|edu|gov|info|biz|me|co|uk|de|nl|be|fr)\b/i;
  if (/[<>{}`\\]/.test(value) || urlLike.test(value)) {
    throw new ThemeFormatError(
      'INVALID_FIELD',
      `Theme "${field}" must be plain text without markup, scripts or URLs.`,
    );
  }
  return value;
}

export function isUserThemeId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_THEME_ID_LENGTH && USER_THEME_ID_RE.test(value);
}

/** Validate one parsed version 1 theme object and return its canonical form. */
export function validateThemeDocument(input: unknown): ThemeDocumentV1 {
  if (!isPlainObject(input)) {
    throw new ThemeFormatError('INVALID_THEME', 'A theme file must contain one JSON object.');
  }
  const format = input.format;
  if (format === undefined) throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing "format".');
  if (format !== THEME_FORMAT) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "format" must be "${THEME_FORMAT}".`);
  }
  const version = input.version;
  if (version === undefined) throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing "version".');
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "version" must be the number ${THEME_VERSION}.`);
  }
  if (version !== THEME_VERSION) {
    throw new ThemeFormatError(
      'UNSUPPORTED_VERSION',
      `Theme format version ${version} is not supported by this version of Sidetone. This version supports version ${THEME_VERSION}.`,
    );
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new ThemeFormatError(
        'UNKNOWN_FIELD',
        `Unknown theme field "${key}". Allowed fields are format, version, name, description, base, accentFrom and tokens.`,
      );
    }
  }
  const base = input.base;
  if (base === undefined) throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing "base".');
  if (base !== 'dark' && base !== 'light') {
    throw new ThemeFormatError('INVALID_FIELD', 'Theme "base" must be "dark" or "light".');
  }
  const name = validatePlainText(input.name, 'name', MAX_THEME_NAME_LENGTH, true);
  const description = validatePlainText(
    input.description,
    'description',
    MAX_THEME_DESCRIPTION_LENGTH,
    false,
  );
  let accentFrom: ThemeAccentSource | undefined;
  if (input.accentFrom !== undefined) {
    if (!isPlainObject(input.accentFrom)) {
      throw new ThemeFormatError('INVALID_FIELD', 'Theme "accentFrom" must be an object with themeId and accent.');
    }
    for (const key of Object.keys(input.accentFrom)) {
      if (key !== 'themeId' && key !== 'accent') {
        throw new ThemeFormatError('UNKNOWN_FIELD', `Unknown theme field "accentFrom.${key}".`);
      }
    }
    const sourceId = input.accentFrom.themeId;
    const sourceAccent = input.accentFrom.accent;
    if (
      typeof sourceId !== 'string' ||
      !(
        resolveThemeId(sourceId) !== null ||
        (sourceId.length <= MAX_THEME_ID_LENGTH && USER_THEME_ID_RE.test(sourceId))
      )
    ) {
      throw new ThemeFormatError(
        'INVALID_FIELD',
        'Theme "accentFrom.themeId" must be a built-in theme id or a user-... theme id.',
      );
    }
    if (typeof sourceAccent !== 'string') {
      throw new ThemeFormatError('INVALID_COLOR', 'Theme "accentFrom.accent" must be a colour string.');
    }
    const normalizedAccent = normalizeThemeColor(sourceAccent);
    if (!normalizedAccent) {
      throw new ThemeFormatError(
        'INVALID_COLOR',
        `Theme "accentFrom.accent" has an invalid colour value ${JSON.stringify(sourceAccent)}. Use ${COLOR_FORMS}.`,
      );
    }
    accentFrom = { themeId: sourceId, accent: normalizedAccent };
  }
  if (!isPlainObject(input.tokens)) {
    throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing the colour object "tokens".');
  }
  const rawTokens = input.tokens;
  for (const token of Object.keys(rawTokens)) {
    if (ALLOWED_COLOR_TOKENS.has(token)) continue;
    if (token in FONT_TOKENS) {
      throw new ThemeFormatError(
        'UNKNOWN_TOKEN',
        `Theme files contain colours only; token "${token}" sets a font and is not allowed.`,
      );
    }
    throw new ThemeFormatError(
      'UNKNOWN_TOKEN',
      `Unknown token "${token}". Only Sidetone colour tokens are allowed; fonts come from the base theme.`,
    );
  }
  const tokens: Record<string, string> = {};
  for (const token of COLOR_TOKENS) {
    if (!Object.prototype.hasOwnProperty.call(rawTokens, token)) continue;
    const rawValue = rawTokens[token];
    if (typeof rawValue !== 'string') {
      throw new ThemeFormatError('INVALID_COLOR', `Token "${token}" must be a colour string.`);
    }
    const normalized = normalizeThemeColor(rawValue);
    if (!normalized) {
      throw new ThemeFormatError(
        'INVALID_COLOR',
        `Token "${token}" has an invalid colour value ${JSON.stringify(rawValue)}. Use ${COLOR_FORMS}.`,
      );
    }
    tokens[token] = normalized;
  }
  const missing = CORE_COLOR_TOKENS.filter((token) => !(token in tokens));
  if (missing.length) {
    throw new ThemeFormatError(
      'MISSING_TOKEN',
      `Theme file is missing required core colour token${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}. Version 1 needs all 16 core colour tokens.`,
    );
  }
  return {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    name,
    ...(description ? { description } : {}),
    base,
    ...(accentFrom ? { accentFrom } : {}),
    tokens,
  };
}

/** Parse and validate the text of a version 1 .sbtheme file. */
export function parseThemeText(text: string, byteLength?: number): ThemeDocumentV1 {
  const size = byteLength ?? text.length;
  if (size > MAX_THEME_FILE_BYTES) {
    throw new ThemeFormatError(
      'FILE_TOO_LARGE',
      `Theme file is too large (${size} bytes). The maximum is ${MAX_THEME_FILE_BYTES / 1024} KB.`,
    );
  }
  const content = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new ThemeFormatError('INVALID_JSON', `Theme file is not valid JSON: ${(err as Error).message}`);
  }
  return validateThemeDocument(parsed);
}

/** Canonical file text: stable key order, two-space indent and a trailing newline. */
export function serializeThemeDocument(input: unknown): string {
  const doc = validateThemeDocument(input);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Merge a theme's colour overrides over its base built-in theme. */
export function resolveThemeTokens(doc: ThemeDocumentV1): Record<string, string> {
  return { ...getTheme(doc.base).tokens, ...doc.tokens };
}
