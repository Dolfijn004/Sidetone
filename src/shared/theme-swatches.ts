/**
 * Effective theme card swatches.
 *
 * A version 2 folder theme can override colour tokens in theme.css. The cards
 * must show those overrides, so resolve the swatch tokens with theme.css on top
 * of the theme tokens and substitute var() references for the card background.
 */
import { THEME_SWATCH_TOKENS } from './themes.js';
import { effectiveThemeTokens } from './theme-effective.js';

/** Base swatch values overlaid with validated theme.css colour declarations. */
export function themeSwatchesWithCss(
  tokens: Record<string, string>,
  themeCss?: string,
): Record<string, string> {
  const effective = effectiveThemeTokens(tokens, themeCss);
  const swatches: Record<string, string> = {};
  for (const token of THEME_SWATCH_TOKENS) swatches[token] = effective[token] ?? tokens[token] ?? '';
  return swatches;
}
