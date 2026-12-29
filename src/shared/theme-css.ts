/**
 * Custom CSS snippets for themes.
 *
 * A snippet is a separate `<name>.css` file in userData/themes. The file starts
 * with a small metadata comment that links it to one theme, keeps its display
 * name when the CSS or the file name is edited later, and remembers whether
 * the snippet is on or off. One CSS box can hold colour custom properties
 * inside `:root` blocks next to element rules written as `.<element> { ... }`.
 * Old snippets with an `element` header field load as that element rule.
 */
import { COLOR_TOKENS, resolveThemeId } from './themes.js';
import { isUserThemeId } from './theme-id.js';

export const THEME_CSS_EXTENSION = 'css';
export const MAX_THEME_CSS_BYTES = 64 * 1024;
export const MAX_THEME_CSS_SNIPPETS = 20;
export const MAX_THEME_CSS_NAME_LENGTH = 60;
export const MAX_THEME_CSS_FILE_NAME_LENGTH = 160;
export const SNIPPET_META_MARKER = 'sidetone-snippet';

/** Fixed UI parts that an element snippet can style. */
export const THEME_ELEMENTS = [
  { id: 'sidebar', label: 'Sidebar', selector: '.sidebar' },
  { id: 'nav-buttons', label: 'Sidebar buttons', selector: '.sideNav .navItem' },
  { id: 'buttons', label: 'Buttons', selector: '.btn' },
  { id: 'cards', label: 'Cards', selector: '.card' },
  { id: 'page-headers', label: 'Page headers', selector: '.pageHead' },
  { id: 'top-bar', label: 'Top bar', selector: '.top-bar' },
  { id: 'pads', label: 'Sound pads', selector: '.pad' },
  { id: 'pad-names', label: 'Pad names', selector: '.pad .name' },
  { id: 'pad-details', label: 'Pad details', selector: '.pad .meta' },
  { id: 'collection-tabs', label: 'Collection tabs', selector: '.tab' },
  { id: 'inputs', label: 'Text fields and dropdowns', selector: '.edInput, .edSelect' },
  { id: 'search-bars', label: 'Search bars', selector: '.searchWrap' },
  {
    id: 'dialogs',
    label: 'Dialogs and drawers',
    selector: 'dialog, .drawer, .addWindow, .themeDeleteDialog, .whatsNewDialog',
  },
] as const;

export type ThemeElementId = (typeof THEME_ELEMENTS)[number]['id'];

/** Extra bytes allowed so a maximum-size old declarations snippet fits after adding its selector wrapper. */
const LEGACY_ELEMENT_WRAP_BYTES = Math.max(
  ...THEME_ELEMENTS.map((element) => `.${element.id} {\n\n}`.length),
);
export const MAX_THEME_CSS_SNIPPET_BYTES = MAX_THEME_CSS_BYTES + LEGACY_ELEMENT_WRAP_BYTES;

/** Throw CSS_TOO_LARGE when CSS saved or stored in the new format exceeds 64 KB. */
export function assertStoredSnippetCssSize(css: string): void {
  const bytes = new TextEncoder().encode(css).byteLength;
  if (bytes > MAX_THEME_CSS_BYTES) {
    throw new ThemeCssError(
      'CSS_TOO_LARGE',
      `Custom CSS is too large (${bytes} bytes). The maximum is ${MAX_THEME_CSS_LABEL} per snippet.`,
    );
  }
}

/** Safe CSS properties that element snippets may set. */
export const THEME_ELEMENT_PROPERTIES = [
  'background',
  'background-color',
  'border',
  'border-color',
  'border-radius',
  'border-style',
  'border-width',
  'box-shadow',
  'color',
  'font-size',
  'font-style',
  'font-weight',
  'letter-spacing',
  'line-height',
  'margin',
  'opacity',
  'outline',
  'outline-color',
  'outline-offset',
  'outline-style',
  'outline-width',
  'padding',
  'text-align',
  'text-decoration',
  'text-shadow',
  'text-transform',
] as const;

/** Safe element properties that accept a colour value, so colour tokens work there. */
export const THEME_ELEMENT_COLOR_PROPERTIES = [
  'background',
  'background-color',
  'border',
  'border-color',
  'box-shadow',
  'color',
  'outline',
  'outline-color',
  'text-decoration',
  'text-shadow',
] as const;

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
  /** Legacy target for old callers; new CSS writes the selector in the snippet. */
  element?: ThemeElementId | null;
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
  | 'INVALID_ELEMENT'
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
const THEME_ELEMENT_IDS = new Set<string>(THEME_ELEMENTS.map((element) => element.id));
const ELEMENT_PROPERTY_SET = new Set<string>(THEME_ELEMENT_PROPERTIES);
const ELEMENT_COLOR_PROPERTY_SET = new Set<string>(THEME_ELEMENT_COLOR_PROPERTIES);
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
const ALLOWED_ELEMENT_FUNCTIONS = new Set([
  ...ALLOWED_COLOR_FUNCTIONS,
  'calc',
  'min',
  'max',
  'clamp',
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'repeating-linear-gradient',
  'repeating-radial-gradient',
  'repeating-conic-gradient',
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

/** True when raw is one of the fixed UI element ids. */
export function isThemeElementId(raw: unknown): raw is ThemeElementId {
  return typeof raw === 'string' && THEME_ELEMENT_IDS.has(raw);
}

/** Look up a fixed UI element definition by id. */
export function getThemeElement(raw: unknown): (typeof THEME_ELEMENTS)[number] | undefined {
  return isThemeElementId(raw) ? THEME_ELEMENTS.find((element) => element.id === raw) : undefined;
}

/** The short selector written in a snippet, for example `.buttons` or `.pads`. */
export function themeElementClassSelector(raw: unknown): string {
  return `.${validateThemeElement(raw)}`;
}

/** Parse an optional element id; null, undefined and '' mean no legacy target. */
export function normalizeThemeElement(raw: unknown): ThemeElementId | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (!isThemeElementId(raw)) {
    throw new ThemeCssError(
      'INVALID_ELEMENT',
      'Choose a UI element from the fixed list. Unknown element CSS targets are not allowed.',
    );
  }
  return raw;
}

/** Validate one element id or throw a readable ThemeCssError. */
export function validateThemeElement(raw: unknown): ThemeElementId {
  const element = normalizeThemeElement(raw);
  if (element === undefined) {
    throw new ThemeCssError('INVALID_ELEMENT', 'Choose a UI element from the fixed list to style.');
  }
  return element;
}

/** Wrap old declarations-only element CSS in the matching allowed class selector. */
export function legacyElementCssToRules(css: string, element: ThemeElementId | string): string {
  const cleanElement = validateThemeElement(element);
  const body = normalizeThemeCssText(css).replace(/^\n+|\n+$/g, '');
  return `.${cleanElement} {\n${body}\n}`;
}

/** Validate one snippet CSS input, converting old declarations plus an element id first. */
export function normalizeSnippetCssInput(css: unknown, legacyElement?: unknown): string {
  if (typeof css !== 'string') throw cssError('Custom CSS must be text.');
  if (legacyElement !== undefined && legacyElement !== null && legacyElement !== '') {
    const element = validateThemeElement(legacyElement);
    assertStoredSnippetCssSize(css);
    const converted = legacyElementCssToRules(css, element);
    validateSnippetCss(converted);
    return normalizeThemeCssText(converted);
  }
  assertStoredSnippetCssSize(css);
  validateSnippetCss(css);
  return normalizeThemeCssText(css);
}

/** Parse an optional snippet metadata header from a `.css` file. Old element headers become class rules. */
export function parseThemeCssFile(
  text: string,
): {
  name: string;
  themeId: string;
  enabled: boolean;
  css: string;
  /** True when the file had an old element field and its CSS was wrapped in a selector. */
  legacy: boolean;
} | null {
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
  const meta = parsed as { name?: unknown; theme?: unknown; enabled?: unknown; element?: unknown };
  if (typeof meta.theme !== 'string') return null;
  if (resolveThemeId(meta.theme) === null && !isUserThemeId(meta.theme)) return null;
  if (meta.enabled !== undefined && typeof meta.enabled !== 'boolean') return null;
  if (meta.element !== undefined && !isThemeElementId(meta.element)) return null;
  let name: string;
  try {
    name = validateSnippetName(meta.name);
  } catch {
    return null;
  }
  const rawCss = text.slice(header[0].length);
  const legacy = meta.element !== undefined;
  const css = legacy
    ? legacyElementCssToRules(rawCss, meta.element as ThemeElementId)
    : rawCss;
  return {
    name,
    themeId: meta.theme,
    enabled: meta.enabled !== false,
    css,
    legacy,
  };
}

export function serializeThemeCssFile(
  name: string,
  themeId: string,
  css: string,
  enabled = true,
): string {
  const cleanName = validateSnippetName(name);
  // The selector lives in the CSS now; only off snippets add a field.
  const meta = JSON.stringify({
    name: cleanName,
    theme: themeId,
    ...(enabled === false ? { enabled: false } : {}),
  });
  return `/* ${SNIPPET_META_MARKER} ${meta} */\n${css}`;
}

/** Map allowed `.element` selectors to the real app selectors for the style layer. */
export function snippetCssForLayer(css: string): string {
  const rules = parseSnippetRules(css);
  let output = '';
  let cursor = 0;
  for (const rule of rules) {
    output += css.slice(cursor, rule.selectorStart);
    if (rule.kind === 'element') {
      const definition = getThemeElement(rule.element);
      if (!definition) {
        throw new ThemeCssError('INVALID_ELEMENT', 'Unknown element CSS target.');
      }
      output += `${definition.selector} ${css.slice(rule.selectorEnd, rule.bodyEnd + 1)}`;
    } else {
      output += css.slice(rule.selectorStart, rule.bodyEnd + 1);
    }
    cursor = rule.bodyEnd + 1;
  }
  output += css.slice(cursor);
  return output;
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

function checkForbiddenCss(value: string, mode: 'color' | 'element' = 'color'): void {
  if (/@/.test(value)) {
    throw cssError(
      mode === 'element'
        ? 'At-rules such as @import are not allowed in custom CSS. Only safe declarations and comments are allowed.'
        : 'At-rules such as @import are not allowed in custom CSS. Only :root colour variables are allowed.',
    );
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
    throw cssError(
      mode === 'element'
        ? 'Quotes are not allowed in custom CSS. Only safe values and /* comments */ are allowed.'
        : 'Quotes are not allowed in custom CSS. Only colour values and /* comments */ are allowed.',
    );
  }
  if (value.includes('\\')) {
    throw cssError('Backslashes are not allowed in custom CSS.');
  }
  if (/[:;{}]/.test(value)) {
    throw cssError(
      mode === 'element'
        ? 'A value cannot contain a colon, semicolon or braces.'
        : 'A colour value cannot contain extra properties or blocks.',
    );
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

type ParsedSnippetRule = {
  kind: 'color' | 'element';
  element?: ThemeElementId;
  selector: string;
  selectorStart: number;
  selectorEnd: number;
  bodyStart: number;
  bodyEnd: number;
};

function unknownSelectorError(selector: string): ThemeCssError {
  const shown = selector.trim() || '(empty)';
  const allowed = THEME_ELEMENTS.map((element) => `.${element.id}`).join(', ');
  return cssError(
    `Unknown selector "${shown}". Use :root { ... } for colour tokens or one of the allowed element selectors: ${allowed}. Write one selector per rule with no combinators or commas.`,
  );
}

/**
 * Validate one CSS box that may mix :root colour blocks and allowed element
 * class-selector rules such as `.buttons { background-color: #151a20; }`.
 */
export function validateSnippetCss(css: unknown): string {
  parseSnippetRules(css);
  return css as string;
}

function validateRootBody(body: string): void {
  let i = 0;
  const length = body.length;
  while (i < length) {
    while (i < length && /\s/.test(body[i])) i += 1;
    if (i >= length) break;
    if (body[i] === ';') {
      i += 1;
      continue;
    }
    if (body[i] === '@') {
      throw cssError('At-rules such as @import are not allowed in custom CSS.');
    }
    const end = body.indexOf(';', i);
    if (end < 0) {
      const rest = body.slice(i).trim();
      if (!rest) break;
      throw cssError('Every custom property must end with a semicolon, for example --accent: #6f4bf0;.');
    }
    const declaration = body.slice(i, end).trim();
    i = end + 1;
    if (!declaration) continue;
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
  }
}

function validateElementDeclarationBody(body: string): void {
  let i = 0;
  const length = body.length;
  while (i < length) {
    while (i < length && /\s/.test(body[i])) i += 1;
    if (i >= length) break;
    if (body[i] === ';') {
      i += 1;
      continue;
    }
    if (body[i] === '@') {
      throw cssError('At-rules such as @import are not allowed in custom CSS. Only safe declarations are allowed.');
    }
    const end = body.indexOf(';', i);
    if (end < 0) {
      const rest = body.slice(i).trim();
      if (!rest) break;
      throw cssError('Every CSS declaration must end with a semicolon, for example color: #ffffff;.');
    }
    const declaration = body.slice(i, end).trim();
    i = end + 1;
    if (!declaration) continue;
    const match = /^([A-Za-z-]+)\s*:\s*([\s\S]+)$/.exec(declaration);
    if (!match) {
      throw cssError('Write each line as property: value; for example color: #ffffff;.');
    }
    const property = match[1].toLowerCase();
    if (!ELEMENT_PROPERTY_SET.has(property)) {
      throw cssError(
        `Property "${match[1]}" is not allowed in element CSS. Safe properties are: ${THEME_ELEMENT_PROPERTIES.join(', ')}.`,
      );
    }
    validateElementValue(match[2], property);
  }
}

function parseSnippetRules(css: unknown): ParsedSnippetRule[] {
  if (typeof css !== 'string') throw cssError('Custom CSS must be text.');
  if (css.includes('\u0000')) throw cssError('Custom CSS cannot contain null characters.');
  const bytes = new TextEncoder().encode(css).byteLength;
  if (bytes > MAX_THEME_CSS_SNIPPET_BYTES) {
    throw new ThemeCssError(
      'CSS_TOO_LARGE',
      `Custom CSS is too large (${bytes} bytes). The maximum is ${MAX_THEME_CSS_LABEL} per snippet.`,
    );
  }
  const clean = stripCssComments(css);
  const rules: ParsedSnippetRule[] = [];
  let i = 0;
  while (i < clean.length) {
    while (i < clean.length && /\s/.test(clean[i])) i += 1;
    if (i >= clean.length) break;
    if (clean[i] === '@') {
      throw cssError('At-rules such as @import are not allowed in custom CSS. Only :root and element rules are allowed.');
    }
    if (clean[i] === '}') {
      throw cssError('Custom CSS has an unmatched closing brace. Remove the extra } or check the rule before it.');
    }
    const selectorStart = i;
    while (i < clean.length && clean[i] !== '{' && clean[i] !== '}' && clean[i] !== ';') i += 1;
    if (i >= clean.length) {
      throw cssError('Every CSS rule needs an opening { and closing }. For example .buttons { background-color: #151a20; }.');
    }
    if (clean[i] !== '{') {
      throw unknownSelectorError(clean.slice(selectorStart, i));
    }
    const selectorEnd = i;
    const selector = clean.slice(selectorStart, selectorEnd).trim();
    let kind: 'color' | 'element';
    let element: ThemeElementId | undefined;
    if (/^:root$/i.test(selector)) {
      kind = 'color';
    } else {
      const match = /^\.([a-z][a-z0-9-]*)$/.exec(selector);
      if (!match || !THEME_ELEMENT_IDS.has(match[1])) throw unknownSelectorError(selector);
      kind = 'element';
      element = match[1] as ThemeElementId;
    }
    const bodyStart = i + 1;
    let j = bodyStart;
    let bodyEnd = -1;
    while (j < clean.length) {
      if (clean[j] === '{') {
        throw cssError('Only declarations are allowed inside a CSS rule. Nested rules and extra braces are not allowed.');
      }
      if (clean[j] === '}') {
        bodyEnd = j;
        break;
      }
      j += 1;
    }
    if (bodyEnd < 0) {
      throw cssError(`The ${selector} rule is not closed. Add } after the last declaration.`);
    }
    const cleanBody = clean.slice(bodyStart, bodyEnd);
    if (/[<>]/.test(cleanBody)) {
      throw cssError('Only CSS declarations and /* comments */ are allowed inside a rule.');
    }
    if (kind === 'color') validateRootBody(cleanBody);
    else validateElementDeclarationBody(cleanBody);
    rules.push({
      kind,
      element,
      selector,
      selectorStart,
      selectorEnd,
      bodyStart,
      bodyEnd,
    });
    i = bodyEnd + 1;
  }
  return rules;
}

function validateElementVarArguments(inner: string, property: string): void {
  if (!ELEMENT_COLOR_PROPERTY_SET.has(property)) {
    throw cssError(
      `var() is not allowed in "${property}". Colour tokens work only in colour properties: ${THEME_ELEMENT_COLOR_PROPERTIES.join(', ')}.`,
    );
  }
  const parts = splitTopLevel(inner, ',');
  const name = parts[0].trim();
  if (!/^--[a-z0-9-]+$/.test(name) || !COLOR_TOKEN_SET.has(name)) {
    throw cssError(`var() in "${property}" must reference a colour token such as --accent.`);
  }
  if (parts.length > 2) {
    throw cssError(`var() in "${property}" can have only one fallback value.`);
  }
  if (parts.length === 2) validateElementValue(parts[1].trim(), property);
}

function validateElementTokens(inner: string, property: string): void {
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '#') {
      const hex = /^#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-f])/i.exec(inner.slice(i));
      if (!hex) throw cssError(`The value in "${property}" contains an invalid hex colour.`);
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
        if (!ALLOWED_ELEMENT_FUNCTIONS.has(fn)) {
          throw cssError(`The function "${word}()" is not allowed in element CSS.`);
        }
        const nested = inner.slice(after + 1, close);
        if (fn === 'var') validateElementVarArguments(nested, property);
        else validateElementTokens(nested, property);
        i = close + 1;
        continue;
      }
      const lower = word.toLowerCase();
      if (lower === 'url' || lower === 'expression' || lower === 'content' || lower === 'important') {
        throw cssError(`"${word}" is not allowed in custom CSS.`);
      }
      if (word.length > 40) {
        throw cssError(`The value in "${property}" contains an unknown word that is too long.`);
      }
      i = end;
      continue;
    }
    if (/[0-9#%.,+\-/*\s]/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === ')') throw cssError('Custom CSS has an unmatched closing parenthesis.');
    if (ch === '(') throw cssError('Custom CSS has an unexpected opening parenthesis.');
    throw cssError(`The value in "${property}" contains characters that are not allowed.`);
  }
}

function validateElementValue(raw: string, property: string): void {
  const value = raw.trim();
  if (!value) throw cssError(`"${property}" needs a value.`);
  checkForbiddenCss(value, 'element');
  if (value.length > 160) {
    throw cssError(`The value in "${property}" is too long.`);
  }
  validateElementTokens(value, property);
}


