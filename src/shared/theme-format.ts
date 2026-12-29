/**
 * Sidetone theme files, format versions 1 and 2.
 *
 * Version 1 is one UTF-8 JSON document in a `.sbtheme` file. Version 2 is a
 * folder `userData/themes/<id>/` with `theme.json` and an optional `theme.css`,
 * or a portable `.sbtheme` file with the same version 2 JSON and an optional
 * `css` field. Version 1 files stay unchanged and keep working.
 */
import { COLOR_TOKENS, CORE_COLOR_TOKENS, FONT_TOKENS, getTheme, resolveThemeId } from './themes.js';
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_CSS_SNIPPETS,
  URL_LIKE_TEXT_RE,
  THEME_ELEMENTS,
  isThemeElementId,
  normalizeThemeCssText,
  validateSnippetCss,
  validateSnippetName,
  validateThemeCss,
  type ThemeElementId,
} from './theme-css.js';
import { MAX_THEME_ID_LENGTH, USER_THEME_ID_RE } from './theme-id.js';

export { MAX_THEME_ID_LENGTH, USER_THEME_ID_RE, isUserThemeId } from './theme-id.js';

export const THEME_FORMAT = 'sidetone-theme';
export const THEME_VERSION = 1;
export const THEME_VERSION_V2 = 2;
export const THEME_EXTENSION = 'sbtheme';
export const THEME_FOLDER_FILE = 'theme.json';
export const THEME_CSS_FILE = 'theme.css';
export const MAX_THEME_FILE_BYTES = 64 * 1024;
// One complete portable file holds the theme JSON (64 KB), theme.css (64 KB)
// and up to 20 snippets of 64 KB. JSON escaping can expand each newline or
// quote to two bytes and a control character to six, so leave room for the
// worst-case escaped text plus the snippet metadata envelope.
export const MAX_THEME_PORTABLE_BYTES =
  MAX_THEME_FILE_BYTES * 6 +
  MAX_THEME_CSS_BYTES * 6 +
  MAX_THEME_CSS_SNIPPETS * (MAX_THEME_CSS_BYTES * 6 + 4096) +
  8192;
export const MAX_THEMES = 200;
export const MAX_TOTAL_THEME_BYTES = 5 * 1024 * 1024;
export const MAX_THEME_NAME_LENGTH = 60;
export const MAX_THEME_DESCRIPTION_LENGTH = 200;

export type ThemeCopyNameOptions = {
  /** Fixed suffix placed after the base name, for example " copy" or " custom". */
  suffix?: string;
  /** Numbering when the name is taken: "Name (2)" or "Name 2". */
  numbering?: 'space' | 'parentheses';
};

/** A free theme name: the base (plus optional suffix), then numbered variants such as Harbor (2) or Harbor copy 2. */
export function freeThemeCopyName(
  sourceName: string,
  existingNames: Iterable<string>,
  options: ThemeCopyNameOptions = {},
): string {
  const trimmed = sourceName.trim() || 'Theme';
  const suffix = options.suffix ?? '';
  const numbering = options.numbering ?? 'space';
  const taken = new Set([...existingNames].map((name) => name.trim().toLowerCase()));
  const max = MAX_THEME_NAME_LENGTH;
  const base = trimmed.slice(0, max - suffix.length).trimEnd();
  let candidate = `${base}${suffix}`;
  let number = 2;
  while (taken.has(candidate.toLowerCase())) {
    const tag = numbering === 'parentheses' ? ` (${number})` : ` ${number}`;
    const room = max - suffix.length - tag.length;
    candidate = `${base.slice(0, room).trimEnd()}${suffix}${tag}`;
    number += 1;
  }
  return candidate;
}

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

export type ThemeDocumentV2 = Omit<ThemeDocumentV1, 'version'> & {
  version: typeof THEME_VERSION_V2;
};

export type ThemeDocument = ThemeDocumentV1 | ThemeDocumentV2;

/** One loose CSS snippet as carried inside a complete `.sbtheme` file. */
export type ThemePortableSnippet = {
  name: string;
  /** Validated CSS for colour tokens or one UI element, with LF line endings. */
  css: string;
  /** The `Use my CSS` on/off state of this snippet. */
  enabled: boolean;
  /** Target UI element; absent for a colour-token snippet. */
  element?: ThemeElementId;
};

/** Optional complete-file fields, only valid in portable version 2 files. */
export type ThemePortableExtras = {
  /** Source theme id, used to detect a same-id conflict on import. */
  id?: string;
  snippets?: ThemePortableSnippet[];
};

/** The portable version 2 `.sbtheme` shape: colours, optional CSS and snippets. */
export type ThemePortableDocument = ThemeDocumentV2 & {
  id?: string;
  css?: string;
  snippets?: ThemePortableSnippet[];
};

export type ThemePortableParseResult = {
  document: ThemeDocument;
  css?: string;
  id?: string;
  snippets?: ThemePortableSnippet[];
};

/** A stored theme with its id, as carried by a private profile or backup. */
export type ThemeDocumentRecord = {
  id: string;
  document: ThemeDocument;
  /** Present for a version 2 folder theme with a theme.css file. */
  css?: string;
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
  | 'INVALID_COLOR'
  | 'INVALID_CSS'
  | 'INVALID_SNIPPET'
  | 'TOO_MANY_SNIPPETS';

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
const ALLOWED_PORTABLE_FIELDS = new Set([...ALLOWED_TOP_FIELDS, 'css', 'id', 'snippets']);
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

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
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
  if (/[<>{}`\\]/.test(value) || URL_LIKE_TEXT_RE.test(value)) {
    throw new ThemeFormatError(
      'INVALID_FIELD',
      `Theme "${field}" must be plain text without markup, scripts or URLs.`,
    );
  }
  return value;
}

function validateCssField(css: unknown): string | undefined {
  if (typeof css !== 'string') {
    throw new ThemeFormatError('INVALID_FIELD', 'Theme "css" must be a string.');
  }
  try {
    validateThemeCss(css);
  } catch (err) {
    throw new ThemeFormatError('INVALID_CSS', err instanceof Error ? err.message : String(err));
  }
  const normalized = normalizeThemeCssText(css);
  return normalized === '' ? undefined : normalized;
}

function validatePortableId(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) {
    throw new ThemeFormatError('INVALID_FIELD', 'Theme "id" must be a built-in theme id or a user-... theme id.');
  }
  if (resolveThemeId(raw) !== null) return raw;
  if (raw.length <= MAX_THEME_ID_LENGTH && USER_THEME_ID_RE.test(raw)) return raw;
  throw new ThemeFormatError(
    'INVALID_FIELD',
    'Theme "id" must be a built-in theme id or a user-... theme id.',
  );
}

function validatePortableSnippets(raw: unknown): ThemePortableSnippet[] {
  if (!Array.isArray(raw)) {
    throw new ThemeFormatError('INVALID_FIELD', 'Theme "snippets" must be a list of CSS snippets.');
  }
  if (raw.length > MAX_THEME_CSS_SNIPPETS) {
    throw new ThemeFormatError(
      'TOO_MANY_SNIPPETS',
      `Theme file has too many CSS snippets (${raw.length}). At most ${MAX_THEME_CSS_SNIPPETS} snippets are allowed per theme.`,
    );
  }
  const snippets: ThemePortableSnippet[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isPlainObject(entry)) {
      throw new ThemeFormatError('INVALID_SNIPPET', 'Every CSS snippet must be an object with a name and CSS.');
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'name' && key !== 'css' && key !== 'enabled' && key !== 'element') {
        throw new ThemeFormatError(
          'UNKNOWN_FIELD',
          `Unknown CSS snippet field "${key}". Allowed fields are name, element, css and enabled.`,
        );
      }
    }
    let name: string;
    try {
      name = validateSnippetName(entry.name);
    } catch (err) {
      throw new ThemeFormatError(
        'INVALID_SNIPPET',
        `A CSS snippet in the theme file has an invalid name: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      throw new ThemeFormatError(
        'INVALID_SNIPPET',
        `Theme file has more than one CSS snippet named "${name}".`,
      );
    }
    seen.add(key);
    let element: ThemeElementId | undefined;
    if (entry.element !== undefined) {
      if (!isThemeElementId(entry.element)) {
        throw new ThemeFormatError(
          'INVALID_SNIPPET',
          `CSS snippet "${name}" targets an unknown element. Allowed elements are: ${THEME_ELEMENTS.map((item) => item.id).join(', ')}.`,
        );
      }
      element = entry.element;
    }
    if (typeof entry.css !== 'string') {
      throw new ThemeFormatError('INVALID_SNIPPET', `CSS snippet "${name}" must have CSS text.`);
    }
    try {
      validateSnippetCss(entry.css, element);
    } catch (err) {
      throw new ThemeFormatError(
        'INVALID_SNIPPET',
        `CSS snippet "${name}" is not valid: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
      throw new ThemeFormatError(
        'INVALID_SNIPPET',
        `CSS snippet "${name}" must have an on/off state of true or false.`,
      );
    }
    snippets.push({
      name,
      ...(element !== undefined ? { element } : {}),
      css: normalizeThemeCssText(entry.css),
      enabled: entry.enabled !== false,
    });
  }
  return snippets;
}

type ValidatedThemeFields = {
  doc: ThemeDocument;
  css?: string;
  id?: string;
  snippets?: ThemePortableSnippet[];
};

function validateThemeFields(
  input: unknown,
  allowCss: boolean,
): ValidatedThemeFields {
  if (!isPlainObject(input)) {
    throw new ThemeFormatError('INVALID_THEME', 'A theme file must contain one JSON object.');
  }
  const format = input.format;
  if (format === undefined) throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing "format".');
  if (format !== THEME_FORMAT) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "format" must be "${THEME_FORMAT}".`);
  }
  const rawVersion = input.version;
  if (rawVersion === undefined) throw new ThemeFormatError('INVALID_FIELD', 'Theme file is missing "version".');
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion)) {
    throw new ThemeFormatError('INVALID_FIELD', `Theme "version" must be the number ${THEME_VERSION} or ${THEME_VERSION_V2}.`);
  }
  if (rawVersion !== THEME_VERSION && rawVersion !== THEME_VERSION_V2) {
    throw new ThemeFormatError(
      'UNSUPPORTED_VERSION',
      `Theme format version ${rawVersion} is not supported by this version of Sidetone. This version supports versions 1 and 2.`,
    );
  }
  const version = rawVersion as 1 | 2;
  const allowedFields = allowCss ? ALLOWED_PORTABLE_FIELDS : ALLOWED_TOP_FIELDS;
  for (const key of Object.keys(input)) {
    if (!allowedFields.has(key)) {
      throw new ThemeFormatError(
        'UNKNOWN_FIELD',
        `Unknown theme field "${key}". Allowed fields are format, version, name, description, base, accentFrom and tokens${allowCss ? ' (and css, id and snippets in version 2 files)' : ''}.`,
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
      `Theme file is missing required core colour token${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}. Version ${version} needs all 16 core colour tokens.`,
    );
  }
  const doc = {
    format: THEME_FORMAT,
    version,
    name,
    ...(description ? { description } : {}),
    base,
    ...(accentFrom ? { accentFrom } : {}),
    tokens,
  } as ThemeDocument;
  let css: string | undefined;
  if (allowCss && input.css !== undefined) {
    if (version !== THEME_VERSION_V2) {
      throw new ThemeFormatError('INVALID_FIELD', 'Theme "css" is only allowed in version 2 theme files.');
    }
    css = validateCssField(input.css);
  }
  let id: string | undefined;
  if (allowCss && input.id !== undefined) {
    if (version !== THEME_VERSION_V2) {
      throw new ThemeFormatError('INVALID_FIELD', 'Theme "id" is only allowed in version 2 theme files.');
    }
    id = validatePortableId(input.id);
  }
  let snippets: ThemePortableSnippet[] | undefined;
  if (allowCss && input.snippets !== undefined) {
    if (version !== THEME_VERSION_V2) {
      throw new ThemeFormatError('INVALID_FIELD', 'Theme "snippets" is only allowed in version 2 theme files.');
    }
    snippets = validatePortableSnippets(input.snippets);
  }
  return {
    doc,
    ...(css !== undefined ? { css } : {}),
    ...(id !== undefined ? { id } : {}),
    ...(snippets !== undefined ? { snippets } : {}),
  };
}

/** Validate one theme object (version 1 or 2) and return its canonical form. */
export function validateThemeDocument(input: unknown): ThemeDocument {
  return validateThemeFields(input, false).doc;
}

/** Validate theme.json in a version 2 folder theme; it must be version 2. */
export function validateFolderThemeDocument(input: unknown): ThemeDocumentV2 {
  const doc = validateThemeFields(input, false).doc;
  if (doc.version !== THEME_VERSION_V2) {
    throw new ThemeFormatError(
      'INVALID_FIELD',
      'Folder theme "theme.json" must use format version 2; version 1 themes are single .sbtheme files.',
    );
  }
  return doc;
}

/** Parse and validate the text of a stored theme document (v1 file or v2 theme.json). */
export function parseThemeText(text: string, byteLengthValue?: number): ThemeDocument {
  const size = byteLengthValue ?? byteLength(text);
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

/** Parse and validate a portable .sbtheme file: version 1 or a complete version 2 file. */
export function parseThemePortableText(
  text: string,
  byteLengthValue?: number,
  maxBytes = MAX_THEME_PORTABLE_BYTES,
): ThemePortableParseResult {
  const size = byteLengthValue ?? byteLength(text);
  if (size > maxBytes) {
    throw new ThemeFormatError(
      'FILE_TOO_LARGE',
      `Theme file is too large (${size} bytes). The maximum is ${Math.round(maxBytes / 1024)} KB.`,
    );
  }
  const content = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new ThemeFormatError('INVALID_JSON', `Theme file is not valid JSON: ${(err as Error).message}`);
  }
  const result = validateThemeFields(parsed, true);
  if (result.doc.version === THEME_VERSION) {
    if (size > MAX_THEME_FILE_BYTES) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${size} bytes). The maximum is ${MAX_THEME_FILE_BYTES / 1024} KB.`,
      );
    }
    return { document: result.doc };
  }
  if (byteLength(serializeThemeDocument(result.doc)) > MAX_THEME_FILE_BYTES) {
    throw new ThemeFormatError(
      'FILE_TOO_LARGE',
      `Theme file is too large. "theme.json" may use at most ${MAX_THEME_FILE_BYTES / 1024} KB.`,
    );
  }
  return {
    document: result.doc,
    ...(result.css !== undefined ? { css: result.css } : {}),
    ...(result.id !== undefined ? { id: result.id } : {}),
    ...(result.snippets !== undefined ? { snippets: result.snippets } : {}),
  };
}

/** Canonical stored file text: stable key order, two-space indent and a trailing newline. */
export function serializeThemeDocument(input: unknown): string {
  const doc = validateThemeDocument(input);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * Canonical portable .sbtheme text. Version 2 files can carry css, an id and
 * CSS snippets. A version 1 document is upgraded to version 2 when complete
 * file fields are supplied, so one export always holds the whole theme.
 */
export function serializeThemeFile(
  input: unknown,
  css?: string | null,
  extras: ThemePortableExtras = {},
): string {
  let doc = validateThemeDocument(input);
  const cleanId = extras.id === undefined ? undefined : validatePortableId(extras.id);
  const cleanSnippets =
    extras.snippets === undefined ? undefined : validatePortableSnippets(extras.snippets);
  const hasCss = css !== undefined && css !== null && css !== '';
  const hasSnippets = cleanSnippets !== undefined && cleanSnippets.length > 0;
  if (doc.version === THEME_VERSION) {
    if (cleanId === undefined && !hasSnippets) {
      if (hasCss) {
        throw new ThemeFormatError('INVALID_FIELD', 'Version 1 theme files cannot contain custom CSS.');
      }
      return serializeThemeDocument(doc);
    }
    doc = validateThemeDocument({ ...doc, version: THEME_VERSION_V2 });
  }
  const v2 = doc as ThemeDocumentV2;
  const cleanCss = css === undefined || css === null ? undefined : validateCssField(css);
  const portable: ThemePortableDocument = {
    ...v2,
    ...(cleanId !== undefined ? { id: cleanId } : {}),
    ...(cleanCss !== undefined ? { css: cleanCss } : {}),
    ...(hasSnippets ? { snippets: cleanSnippets } : {}),
  };
  return `${JSON.stringify(portable, null, 2)}\n`;
}

/** Merge a theme's colour overrides over its base built-in theme. */
export function resolveThemeTokens(doc: ThemeDocumentV1 | ThemeDocumentV2): Record<string, string> {
  return { ...getTheme(doc.base).tokens, ...doc.tokens };
}
