/**
 * Effective theme card swatches.
 *
 * A version 2 folder theme can override colour tokens in theme.css. The cards
 * must show those overrides, so resolve the swatch tokens with theme.css on top
 * of the theme tokens and substitute var() references for the card background.
 */
import { THEME_SWATCH_TOKENS } from './themes.js';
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

/** Base swatch values overlaid with validated theme.css colour declarations. */
export function themeSwatchesWithCss(
  tokens: Record<string, string>,
  themeCss?: string,
): Record<string, string> {
  const swatches: Record<string, string> = {};
  for (const token of THEME_SWATCH_TOKENS) swatches[token] = tokens[token] ?? '';
  if (!themeCss) return swatches;
  let declarations: Record<string, string>;
  try {
    declarations = extractThemeCssDeclarations(themeCss);
  } catch {
    return swatches;
  }
  if (!Object.keys(declarations).length) return swatches;
  const combined: Record<string, string> = { ...tokens, ...declarations };
  const cache = new Map<string, string | null>();
  const resolve = (token: string, stack: Set<string> = new Set()): string | null => {
    if (cache.has(token)) return cache.get(token) ?? null;
    if (stack.has(token)) return tokens[token] ?? null;
    const raw = combined[token];
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const next = new Set(stack);
    next.add(token);
    const resolved = substituteVars(raw.trim(), (name) => resolve(name, next));
    // A self-reference with no useful substitution falls back to the base token.
    const result = resolved.trim() || tokens[token] || null;
    cache.set(token, result);
    return result;
  };
  for (const token of THEME_SWATCH_TOKENS) {
    const value = resolve(token);
    if (value) swatches[token] = value;
  }
  return swatches;
}
