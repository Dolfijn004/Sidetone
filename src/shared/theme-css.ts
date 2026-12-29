/**
 * Custom CSS snippets for themes.
 *
 * A snippet is a separate `<name>.css` file in userData/themes. The file starts
 * with a small metadata comment that links it to one theme, keeps its display
 * name when the CSS or the file name is edited later, and remembers whether
 * the snippet is on or off. Only colour custom properties inside `:root`
 * blocks and comments are accepted.
 */
import { COLOR_TOKENS, resolveThemeId } from './themes.js';
import { isUserThemeId } from './theme-id.js';

export const THEME_CSS_EXTENSION = 'css';
export const MAX_THEME_CSS_BYTES = 64 * 1024;
export const MAX_THEME_CSS_SNIPPETS = 20;
export const MAX_THEME_CSS_NAME_LENGTH = 60;
export const MAX_THEME_CSS_FILE_NAME_LENGTH = 160;
export const SNIPPET_META_MARKER = 'sidetone-snippet';

export type ThemeCssSnippetSummary = {
  /** Actual file name in the themes folder, without a folder path. */
  file: string;
  /** Display name kept in the snippet metadata. */
  name: string;
  themeId: string;
  /** False when the snippet is turned off; its CSS layer is then not applied. */
  enabled: boolean;
};

/** One snippet as carried by a private profile or backup. */
export type ThemeCssSnippetRecord = {
  file: string;
  name: string;
  themeId: string;
  enabled: boolean;
  css: string;
};

export type ThemeCssSnippet = ThemeCssSnippetSummary & {
  css: string;
};

export type ThemeCssList = {
  themeId: string;
  snippets: ThemeCssSnippetSummary[];
  activeFile: string | null;
};

export type ThemeCssSaveRequest = {
  themeId: string;
  /** Existing file to overwrite; omit to create a new snippet with `name`. */
  file?: string | null;
  name?: string;
  css: string;
  /** New snippets default to on; new snippets can start off too. */
  enabled?: boolean;
};

export type ThemeCssRenameRequest = {
  themeId: string;
  file: string;
  name: string;
};

export type ThemeCssDeleteRequest = {
  themeId: string;
  file: string;
};

export type ThemeCssDeleteResult = {
  deletedFile: string;
  activeFile: string | null;
};

export type ThemeCssEnabledRequest = {
  themeId: string;
  file: string;
  enabled: boolean;
};

export type ThemeCssErrorCode =
  | 'INVALID_THEME_ID'
  | 'INVALID_NAME'
  | 'INVALID_CSS'
  | 'CSS_TOO_LARGE'
  | 'SNIPPET_LIMIT'
  | 'INVALID_FILE'
  | 'INVALID_ENABLED'
  | 'SNIPPET_NOT_FOUND'
  | 'DUPLICATE_NAME'
  | 'THEME_CSS_IO';

export class ThemeCssError extends Error {
  readonly code: ThemeCssErrorCode;

  constructor(code: ThemeCssErrorCode, message: string) {
    super(message);
    this.name = 'ThemeCssError';
    this.code = code;
  }
}

const COLOR_TOKEN_SET = new Set<string>(COLOR_TOKENS);
const COLOR_NAMES = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue ' +
    'blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk ' +
    'crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki ' +
    'darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue ' +
    'dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite ' +
    'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen ' +
    'lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen ' +
    'magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
    'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream ' +
    'mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen ' +
    'steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen ' +
    'transparent currentcolor'
  ).split(' '),
);
const ALLOWED_COLOR_FUNCTIONS = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
  'color-mix',
  'light-dark',
  'var',
]);
const COLOR_ARGUMENT_WORDS = new Set([
  ...COLOR_NAMES,
  'from',
  'none',
  'in',
  'r',
  'g',
  'b',
  'a',
  'h',
  's',
  'l',
  'c',
  'w',
  'x',
  'y',
  'z',
  'alpha',
  'deg',
  'grad',
  'rad',
  'turn',
  'srgb',
  'srgb-linear',
  'display-p3',
  'a98-rgb',
  'prophoto-rgb',
  'rec2020',
  'xyz',
  'xyz-d50',
  'xyz-d65',
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'shorter',
  'longer',
  'increasing',
  'decreasing',
  'hue',
]);

/** Text that looks like a URL or markup, refused in names and descriptions. */
export const URL_LIKE_TEXT_RE =
  /(?:https?|ftp|data|javascript|file|vbscript):|\burl\s*\(|(?:^|[\s(])(?:www\.|\/\/)|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|edu|gov|info|biz|me|co|uk|de|nl|be|fr)\b/i;

const MAX_THEME_CSS_LABEL = `${MAX_THEME_CSS_BYTES / 1024} KB`;

function cssError(message: string): ThemeCssError {
  return new ThemeCssError('INVALID_CSS', message);
}

/** Validate a snippet display name and return its trimmed value. */
export function validateSnippetName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ThemeCssError('INVALID_NAME', 'A snippet needs a name.');
  }
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    throw new ThemeCssError('INVALID_NAME', 'A snippet name must be plain single-line text.');
  }
  const value = raw.trim();
  if (!value) {
    throw new ThemeCssError('INVALID_NAME', 'Enter a snippet name.');
  }
  if (value.length > MAX_THEME_CSS_NAME_LENGTH) {
    throw new ThemeCssError(
      'INVALID_NAME',
      `A snippet name can have at most ${MAX_THEME_CSS_NAME_LENGTH} characters.`,
    );
  }
  if (/[<>{}`\\]/.test(value) || value.includes('*/') || URL_LIKE_TEXT_RE.test(value)) {
    throw new ThemeCssError(
      'INVALID_NAME',
      'A snippet name must be plain text without markup, scripts or URLs.',
    );
  }
  return value;
}

/** Turn a snippet name into a safe lowercase `.css` file name. */
export function themeCssFileStem(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  const stem = slug || 'snippet';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem) ? `${stem}-css` : stem;
}

/** Accept only a bare `.css` file name that can stay directly in userData/themes. */
export function isSnippetFileName(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  if (value.length > MAX_THEME_CSS_FILE_NAME_LENGTH) return false;
  if (/[\u0000-\u001f\u007f/\\<>:"|?*]/.test(value)) return false;
  if (value === '.' || value === '..' || value.startsWith('.')) return false;
  return value.toLowerCase().endsWith(`.${THEME_CSS_EXTENSION}`);
}

/** Parse an optional snippet metadata header from a `.css` file. */
export function parseThemeCssFile(
  text: string,
): { name: string; themeId: string; enabled: boolean; css: string } | null {
  if (typeof text !== 'string') return null;
  const header =
    /^\uFEFF?\s*\/\*\s*sidetone-snippet\s+(\{[^\r\n]*\})\s*\*\/[ \t]*(?:\r?\n)?/.exec(text);
  if (!header) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(header[1]);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const meta = parsed as { name?: unknown; theme?: unknown; enabled?: unknown };
  if (typeof meta.theme !== 'string') return null;
  if (resolveThemeId(meta.theme) === null && !isUserThemeId(meta.theme)) return null;
  if (meta.enabled !== undefined && typeof meta.enabled !== 'boolean') return null;
  let name: string;
  try {
    name = validateSnippetName(meta.name);
  } catch {
    return null;
  }
  return {
    name,
    themeId: meta.theme,
    enabled: meta.enabled !== false,
    css: text.slice(header[0].length),
  };
}

export function serializeThemeCssFile(
  name: string,
  themeId: string,
  css: string,
  enabled = true,
): string {
  const cleanName = validateSnippetName(name);
  // Keep the old header for enabled snippets; off snippets add one field.
  const meta = JSON.stringify({
    name: cleanName,
    theme: themeId,
    ...(enabled === false ? { enabled: false } : {}),
  });
  return `/* ${SNIPPET_META_MARKER} ${meta} */\n${css}`;
}

function stripCssComments(css: string): string {
  let output = '';
  let i = 0;
  while (i < css.length) {
    if (css.startsWith('/*', i)) {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) throw cssError('A comment in custom CSS is not closed. Add */ to close it.');
      // Keep line breaks so error text and line structure stay readable.
      output += css.slice(i, end + 2).replace(/[^\r\n]/g, ' ');
      i = end + 2;
      continue;
    }
    output += css[i];
    i += 1;
  }
  return output;
}

function splitTopLevel(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (depth < 0) throw cssError('Custom CSS has an unmatched closing parenthesis.');
    if (ch === delimiter && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) throw cssError('Custom CSS has an unclosed parenthesis.');
  parts.push(value.slice(start));
  return parts;
}

function closingParen(value: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < value.length; i += 1) {
    if (value[i] === '(') depth += 1;
    else if (value[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function checkForbiddenCss(value: string): void {
  if (/@/.test(value)) {
    throw cssError('At-rules such as @import are not allowed in custom CSS. Only :root colour variables are allowed.');
  }
  if (/!\s*important\b/i.test(value)) {
    throw cssError('!important is not allowed in custom CSS.');
  }
  if (/\burl\s*\(/i.test(value) || /\burl\b/i.test(value)) {
    throw cssError('url() is not allowed in custom CSS.');
  }
  if (value.includes('//')) {
    throw cssError('Only /* ... */ comments are allowed in custom CSS.');
  }
  if (/\bexpression\s*\(/i.test(value) || /\bexpression\b/i.test(value)) {
    throw cssError('expression() is not allowed in custom CSS.');
  }
  if (/\bcontent\b/i.test(value)) {
    throw cssError('The content property is not allowed in custom CSS.');
  }
  if (/["'`]/.test(value)) {
    throw cssError('Quotes are not allowed in custom CSS. Only colour values and /* comments */ are allowed.');
  }
  if (value.includes('\\')) {
    throw cssError('Backslashes are not allowed in custom CSS.');
  }
  if (/[:;{}]/.test(value)) {
    throw cssError('A colour value cannot contain extra properties or blocks.');
  }
}

function validateVarArguments(inner: string, token: string): void {
  const parts = splitTopLevel(inner, ',');
  const name = parts[0].trim();
  if (!/^--[a-z0-9-]+$/.test(name) || !COLOR_TOKEN_SET.has(name)) {
    throw cssError(`var() in "${token}" must reference a colour token such as --accent.`);
  }
  if (parts.length > 2) {
    throw cssError(`var() in "${token}" can have only one fallback value.`);
  }
  if (parts.length === 2) validateColorValue(parts[1].trim(), token);
}

function validateColorArguments(inner: string, token: string): void {
  if (!inner.trim()) throw cssError(`The colour function in "${token}" needs a value.`);
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '#') {
      const hex = /^#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-f])/i.exec(inner.slice(i));
      if (!hex) throw cssError(`The colour value in "${token}" contains an invalid hex colour.`);
      i += hex[0].length;
      continue;
    }
    const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(inner.slice(i));
    if (number) {
      i += number[0].length;
      continue;
    }
    if (/[a-z-]/i.test(ch)) {
      let end = i + 1;
      while (end < inner.length && /[a-z0-9-]/i.test(inner[end])) end += 1;
      const word = inner.slice(i, end);
      let after = end;
      while (after < inner.length && /\s/.test(inner[after])) after += 1;
      if (inner[after] === '(') {
        const close = closingParen(inner, after);
        if (close < 0) throw cssError('Custom CSS has an unclosed parenthesis.');
        const fn = word.toLowerCase();
        if (fn === 'url') throw cssError('url() is not allowed in custom CSS.');
        if (fn === 'expression') throw cssError('expression() is not allowed in custom CSS.');
        if (!ALLOWED_COLOR_FUNCTIONS.has(fn)) {
          throw cssError(`The function "${word}()" is not allowed in custom CSS. Only colour values are allowed.`);
        }
        const nested = inner.slice(after + 1, close);
        if (fn === 'var') validateVarArguments(nested, token);
        else validateColorArguments(nested, token);
        i = close + 1;
        continue;
      }
      const lower = word.toLowerCase();
      if (lower === 'url' || lower === 'expression' || lower === 'content' || lower === 'important') {
        throw cssError(`"${word}" is not allowed in custom CSS.`);
      }
      if (!COLOR_ARGUMENT_WORDS.has(lower)) {
        throw cssError(`The colour value in "${token}" contains an unknown word "${word}".`);
      }
      i = end;
      continue;
    }
    if (/[0-9#%.,+\-/\s]/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === ')') throw cssError('Custom CSS has an unmatched closing parenthesis.');
    if (ch === '(') throw cssError('Custom CSS has an unexpected opening parenthesis.');
    throw cssError(`The colour value in "${token}" contains characters that are not allowed.`);
  }
}

function validateColorValue(raw: string, token: string): void {
  const value = raw.trim();
  if (!value) throw cssError(`"${token}" needs a colour value.`);
  checkForbiddenCss(value);
  if (value.length > 160) {
    throw cssError(`The colour value in "${token}" is too long.`);
  }
  if (value.startsWith('#')) {
    if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
      throw cssError(`The value "${value}" is not a valid hex colour for "${token}".`);
    }
    return;
  }
  if (/^[a-z][a-z0-9-]*$/i.test(value)) {
    if (!COLOR_NAMES.has(value.toLowerCase())) {
      throw cssError(`"${token}" must be a colour value; "${value}" is not a colour.`);
    }
    return;
  }
  const fnMatch = /^([a-z-]+)\s*\(/.exec(value);
  if (!fnMatch) {
    throw cssError(`"${token}" must be a colour value, for example #6f4bf0, rgb(111 75 240) or var(--accent).`);
  }
  const fn = fnMatch[1].toLowerCase();
  const openIndex = value.indexOf('(', fnMatch[0].length - 1);
  const close = closingParen(value, openIndex);
  if (close < 0) throw cssError('Custom CSS has an unclosed parenthesis.');
  if (close !== value.length - 1) {
    throw cssError(`"${token}" must contain one colour value.`);
  }
  if (fn === 'url') throw cssError('url() is not allowed in custom CSS.');
  if (fn === 'expression') throw cssError('expression() is not allowed in custom CSS.');
  if (fn === 'content') throw cssError('The content property is not allowed in custom CSS.');
  if (!ALLOWED_COLOR_FUNCTIONS.has(fn)) {
    throw cssError(`The function "${fnMatch[1]}()" is not allowed in custom CSS. Only colour values are allowed.`);
  }
  const inner = value.slice(openIndex + 1, close);
  if (fn === 'var') validateVarArguments(inner, token);
  else validateColorArguments(inner, token);
}

/** Normalize line endings so loaded text matches the browser textarea. */
export function normalizeThemeCssText(css: string): string {
  return css.replace(/\r\n?/g, '\n');
}

/**
 * Only one snippet can be active per theme. Keep the first enabled snippet of
 * each theme and turn the other enabled ones off; every snippet keeps its CSS.
 */
export function keepOneEnabledPerTheme<T extends { themeId: string; enabled: boolean }>(
  snippets: readonly T[],
): T[] {
  const activeThemes = new Set<string>();
  return snippets.map((snippet) => {
    if (!snippet.enabled) return snippet;
    if (activeThemes.has(snippet.themeId)) return { ...snippet, enabled: false };
    activeThemes.add(snippet.themeId);
    return snippet;
  });
}

/**
 * Read the colour declarations from validated theme CSS, last declaration wins.
 * Used by the theme cards so swatches show the same colours the active theme uses.
 */
export function extractThemeCssDeclarations(css: string): Record<string, string> {
  const values: Record<string, string> = {};
  const clean = stripCssComments(css);
  const block = /:root\s*\{([^}]*)\}/gi;
  let match: RegExpExecArray | null;
  while ((match = block.exec(clean))) {
    const declaration = /(--[A-Za-z0-9-]+)\s*:\s*([^;]+);/g;
    let entry: RegExpExecArray | null;
    while ((entry = declaration.exec(match[1]))) {
      values[entry[1]] = entry[2].trim();
    }
  }
  return values;
}

/**
 * Validate colour-only CSS and return it unchanged. Throws ThemeCssError with
 * an English explanation when anything except `:root` colour variables and
 * comments is present.
 */
export function validateThemeCss(css: unknown): string {
  if (typeof css !== 'string') throw cssError('Custom CSS must be text.');
  if (css.includes('\u0000')) throw cssError('Custom CSS cannot contain null characters.');
  const bytes = new TextEncoder().encode(css).byteLength;
  if (bytes > MAX_THEME_CSS_BYTES) {
    throw new ThemeCssError(
      'CSS_TOO_LARGE',
      `Custom CSS is too large (${bytes} bytes). The maximum is ${MAX_THEME_CSS_LABEL} per snippet.`,
    );
  }
  const clean = stripCssComments(css);
  if (/[<>]/.test(clean)) {
    throw cssError('Only :root { --token: value; } blocks and comments are allowed in custom CSS.');
  }
  let i = 0;
  const length = clean.length;
  while (i < length) {
    while (i < length && /\s/.test(clean[i])) i += 1;
    if (i >= length) break;
    if (clean[i] === '@') {
      throw cssError('At-rules such as @import are not allowed in custom CSS. Only :root colour variables are allowed.');
    }
    if (clean[i] === '}') {
      throw cssError('Only :root { --token: value; } blocks and comments are allowed in custom CSS.');
    }
    const selector = /^:root(?![A-Za-z0-9_-])/i.exec(clean.slice(i));
    if (!selector) {
      throw cssError('Only :root { --token: value; } blocks and comments are allowed in custom CSS.');
    }
    i += selector[0].length;
    while (i < length && /\s/.test(clean[i])) i += 1;
    if (clean[i] !== '{') {
      throw cssError('After :root, add an opening { and colour declarations.');
    }
    i += 1;
    let closed = false;
    while (i < length) {
      while (i < length && /\s/.test(clean[i])) i += 1;
      if (i >= length) break;
      if (clean[i] === '}') {
        i += 1;
        closed = true;
        break;
      }
      if (clean[i] === ';') {
        i += 1;
        continue;
      }
      if (clean[i] === '@') {
        throw cssError('At-rules such as @import are not allowed in custom CSS. Only :root colour variables are allowed.');
      }
      let end = i;
      while (end < length && clean[end] !== ';' && clean[end] !== '}') end += 1;
      const declaration = clean.slice(i, end).trim();
      if (end >= length) {
        throw cssError('A :root block in custom CSS is not closed. Add } after the last declaration.');
      }
      if (clean[end] === '}') {
        if (declaration) {
          throw cssError('Every custom property must end with a semicolon, for example --accent: #6f4bf0;.');
        }
        i = end + 1;
        closed = true;
        break;
      }
      if (!declaration) {
        i = end + 1;
        continue;
      }
      const match = /^(--[A-Za-z0-9-]+)\s*:\s*([\s\S]+)$/.exec(declaration);
      if (!match) {
        if (/^\s*[A-Za-z-]+\s*:/.test(declaration)) {
          throw cssError('Only custom properties such as --accent are allowed inside :root. Layout properties are not allowed.');
        }
        throw cssError('Only :root { --token: value; } blocks and comments are allowed in custom CSS.');
      }
      const token = match[1];
      if (!COLOR_TOKEN_SET.has(token)) {
        throw cssError(`Unknown colour token "${token}". Only Sidetone colour tokens are allowed in custom CSS.`);
      }
      validateColorValue(match[2], token);
      i = end + 1;
    }
    if (!closed) {
      throw cssError('A :root block in custom CSS is not closed. Add } after the last declaration.');
    }
  }
  return css;
}
