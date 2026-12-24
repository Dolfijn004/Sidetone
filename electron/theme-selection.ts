/**
 * Resolve the selected theme against the built-ins and the custom themes that
 * the theme service loaded. Main uses this for boot, IPC and window colours.
 */
import {
  DEFAULT_THEME_ID,
  THEMES,
  resolveThemeId,
  themeBackground,
  themePayloadFor,
  themeSummaryFor,
  type ThemeId,
  type ThemePayload,
  type ThemeSummary,
} from '../src/shared/themes.js';
import { isUserThemeId } from '../src/shared/theme-format.js';
import { effectiveThemeTokens } from '../src/shared/theme-effective.js';
import { themeSwatchesWithCss } from '../src/shared/theme-swatches.js';
import type { ThemeInfo, ThemeService } from './theme-service.js';

type ThemeLookup = Pick<ThemeService, 'getTheme'> | null;

function builtinInfo(id: ThemeId): ThemeInfo {
  const theme = THEMES.find((entry) => entry.id === id) ?? THEMES[0];
  return {
    id: theme.id,
    name: theme.name,
    description: theme.description,
    base: theme.base,
    source: 'built-in',
    tokens: { ...theme.tokens },
  };
}

/** Return the resolved theme for an id, or null when it is unknown or gone. */
export function resolveThemeInfo(service: ThemeLookup, id: unknown): ThemeInfo | null {
  const builtin = resolveThemeId(id);
  if (builtin) return builtinInfo(builtin);
  if (typeof id === 'string' && isUserThemeId(id)) {
    const theme = service?.getTheme(id) ?? null;
    if (theme && theme.source === 'user') return theme;
  }
  return null;
}

/** True when a built-in or a loaded custom theme has this id. */
export function isThemeAvailable(service: ThemeLookup, id: unknown): boolean {
  return resolveThemeInfo(service, id) !== null;
}

/**
 * Resolve an active selection. A missing or broken custom theme falls back to
 * Default (dark) and reports one `[theme]` log line.
 */
export function activeThemeInfo(
  service: ThemeLookup,
  themeId: unknown,
  log?: (message: string) => void,
): ThemeInfo {
  const found = resolveThemeInfo(service, themeId);
  if (found) return found;
  log?.(`[theme] unknown theme id ${JSON.stringify(themeId)} in settings; using Default (dark)`);
  return builtinInfo(DEFAULT_THEME_ID);
}

/** The blocking boot payload and the active-theme IPC payload. */
export function activeThemePayload(
  service: ThemeLookup,
  themeId: unknown,
  log?: (message: string) => void,
): ThemePayload {
  return themePayloadFor(activeThemeInfo(service, themeId, log));
}

/** Electron's window background prefers a plain #rrggbb colour. */
function windowBackground(token: string | undefined, fallback: string): string {
  if (!token) return fallback;
  const text = token.trim();
  const hex = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text);
  if (hex) return `#${hex[1].toLowerCase()}`;
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0(?:\.\d+)?|\.\d+|1(?:\.0+)?))?\s*\)$/i.exec(text);
  if (rgb) {
    const channels = [rgb[1], rgb[2], rgb[3]].map((value) => Number(value));
    if (channels.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
      return `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return fallback;
}

/** The window background for a selection, including custom `--bg`. */
export function activeThemeBackground(
  service: ThemeLookup,
  themeId: unknown,
  log?: (message: string) => void,
): string {
  const theme = activeThemeInfo(service, themeId, log);
  const effective = effectiveThemeTokens(theme.tokens, theme.themeCss);
  return windowBackground(effective['--bg'], themeBackground(DEFAULT_THEME_ID));
}

/** The small list for Settings → Appearance: built-ins first, then customs. */
export function listThemeSummaries(service: ThemeService | null): ThemeSummary[] {
  const themes: ThemeInfo[] = service
    ? service.listThemes()
    : THEMES.map((theme) => ({
        id: theme.id,
        name: theme.name,
        description: theme.description,
        base: theme.base,
        source: 'built-in' as const,
        tokens: { ...theme.tokens },
      }));
  return themes.map((theme) => {
    const summary = themeSummaryFor(theme);
    if (theme.themeCss) summary.swatches = themeSwatchesWithCss(theme.tokens, theme.themeCss);
    return summary;
  });
}
