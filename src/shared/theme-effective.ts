/**
 * Effective theme tokens: the stored theme tokens with a version 2 folder
 * theme's validated theme.css declarations on top and then the active loose
 * custom CSS snippet when it is on, resolving var() references.
 *
 * Accent controls, the window background, theme card swatches and the editor
 * contrast warning all use this resolver so they agree with the CSS layer that
 * is actually applied in the window.
 */
import { ACCENT_DERIVED_TOKENS } from './theme-accent.js';
import { extractThemeCssDeclarations } from './theme-css.js';

function topLevelComma(value: string): number {
  let depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) return index;
  }
  return -1;
}

function substituteVars(
  value: string,
  resolve: (token: string) => string | null,
  depth = 0,
): string {
  if (depth > 20) return value;
  let output = '';
  let at = 0;
  while (at < value.length) {
    const start = value.toLowerCase().indexOf('var(', at);
    if (start < 0) {
      output += value.slice(at);
      break;
    }
    output += value.slice(at, start);
    let parenDepth = 0;
    let end = start + 3;
    for (; end < value.length; end += 1) {
      if (value[end] === '(') parenDepth += 1;
      else if (value[end] === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) break;
      }
    }
    if (end >= value.length) {
      output += value.slice(start);
      break;
    }
    const inner = value.slice(start + 4, end);
    const comma = topLevelComma(inner);
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma < 0 ? null : inner.slice(comma + 1).trim();
    const replacement = resolve(name);
    if (replacement) output += replacement;
    else if (fallback) output += substituteVars(fallback, resolve, depth + 1);
    at = end + 1;
  }
  return output;
}

/** Validated :root colour declarations from theme.css, last declaration wins. */
export function themeCssDeclarations(themeCss?: string): Record<string, string> {
  if (!themeCss) return {};
  try {
    return extractThemeCssDeclarations(themeCss);
  } catch {
    return {};
  }
}

/** The colour tokens a folder theme's theme.css overrides. */
export function themeCssTokenOverrides(themeCss?: string): string[] {
  const declarations = themeCssDeclarations(themeCss);
  return Object.keys(declarations);
}

/** True when theme.css sets any token that the accent picker derives or changes. */
export function themeCssLocksAccent(themeCss?: string): boolean {
  if (!themeCss) return false;
  const declarations = themeCssDeclarations(themeCss);
  return ACCENT_DERIVED_TOKENS.some((token) => Object.prototype.hasOwnProperty.call(declarations, token));
}

/** True when a loose custom CSS snippet sets an accent token. */
export function snippetCssLocksAccent(snippetCss?: string): boolean {
  if (!snippetCss) return false;
  const declarations = themeCssDeclarations(snippetCss);
  return ACCENT_DERIVED_TOKENS.some((token) => Object.prototype.hasOwnProperty.call(declarations, token));
}

export type AccentLockSource = 'theme.css' | 'snippet';

/** Which custom CSS layer sets the accent, or null when the accent is free. */
export function accentLockSource(themeCss?: string, snippetCss?: string): AccentLockSource | null {
  if (themeCssLocksAccent(themeCss)) return 'theme.css';
  if (snippetCssLocksAccent(snippetCss)) return 'snippet';
  return null;
}

/**
 * Overlay theme.css and then the active loose snippet on the stored tokens
 * and resolve var() references. A self-reference or unresolved var() falls
 * back to the stored theme token, so a broken cycle never blanks a colour.
 */
export function effectiveThemeTokens(
  tokens: Record<string, string>,
  themeCss?: string,
  snippetCss?: string,
): Record<string, string> {
  const declarations = { ...themeCssDeclarations(themeCss), ...themeCssDeclarations(snippetCss) };
  const combined: Record<string, string> = { ...tokens, ...declarations };
  const cache = new Map<string, string | null>();
  const resolve = (token: string, stack: Set<string> = new Set()): string | null => {
    if (cache.has(token)) return cache.get(token) ?? null;
    if (stack.has(token)) return tokens[token] ?? combined[token] ?? null;
    const raw = combined[token];
    if (typeof raw !== 'string') return tokens[token] ?? null;
    const next = new Set(stack);
    next.add(token);
    const resolved = substituteVars(raw.trim(), (name) => resolve(name, next));
    const result = resolved.trim() || tokens[token] || null;
    cache.set(token, result);
    return result;
  };
  const effective: Record<string, string> = {};
  for (const key of Object.keys(combined)) {
    const value = resolve(key);
    if (typeof value === 'string') effective[key] = value;
  }
  return effective;
}
