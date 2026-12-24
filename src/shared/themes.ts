/**
 * Built-in Sidetone themes.
 *
 * A theme is a complete set of the same colour and font tokens as the Default
 * :root block in src/styles.css. The app writes the active theme to a generated
 * <style id="sidetone-theme-tokens"> layer, so component CSS only reads tokens.
 */

export type ThemeId = 'dark' | 'light';

export const DEFAULT_THEME_ID: ThemeId = 'dark';

export const CORE_COLOR_TOKENS = [
  '--bg',
  '--sidebar',
  '--surface',
  '--surface-2',
  '--surface-3',
  '--text',
  '--muted',
  '--line',
  '--accent',
  '--accent-soft',
  '--accent-text',
  '--danger',
  '--danger-soft',
  '--ok',
  '--ok-soft',
  '--warn',
] as const;

export const DECK_COLOR_TOKENS = [
  '--deck-nav',
  '--deck-folder',
  '--deck-play',
  '--deck-mat',
  '--deck-board',
  '--deck-board-top',
  '--deck-key',
  '--deck-key-top',
  '--deck-panel',
  '--deck-panel-edge',
  '--deck-rim',
  '--deck-hairline',
  '--deck-ink',
  '--deck-ink-soft',
  '--deck-on-folder',
  '--deck-hint',
  '--deck-focus',
  '--deck-danger',
  '--deck-menu-hover',
] as const;

export const FONT_TOKENS: Record<string, string> = {
  '--font-ui': '"Segoe UI", Inter, system-ui, -apple-system, sans-serif',
  '--font-mono': 'ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace',
  '--font-emoji': '"Segoe UI Emoji", "Apple Color Emoji", sans-serif',
};

export const THEME_SWATCH_TOKENS = ['--bg', '--surface', '--accent', '--ok', '--text'] as const;

const DARK_CORE: Record<string, string> = {
  '--bg': '#0b0d12',
  '--sidebar': '#10131b',
  '--surface': '#171b25',
  '--surface-2': '#1e2330',
  '--surface-3': '#2a3142',
  '--text': '#e9edf6',
  '--muted': '#8d97ab',
  '--line': '#262c3a',
  '--accent': '#6f4bf0',
  '--accent-soft': '#262047',
  '--accent-text': '#b3a5ff',
  '--danger': '#ff6b81',
  '--danger-soft': '#2a1620',
  '--ok': '#3ddc97',
  '--ok-soft': '#14281f',
  '--warn': '#ffc453',
};

/**
 * The real deck drawing in src/deck.ts keeps its fixed hardware colours. These
 * tokens style the on-screen deck page around it.
 */
const DARK_DECK: Record<string, string> = {
  '--deck-nav': '#7c5cff',
  '--deck-folder': '#fbbf24',
  '--deck-play': '#2ee6a8',
  '--deck-mat': '#0a0c11',
  '--deck-board': '#0b0d12',
  '--deck-board-top': '#13161f',
  '--deck-key': '#10131a',
  '--deck-key-top': '#171b25',
  '--deck-panel': '#12151d',
  '--deck-panel-edge': '#262c3a',
  '--deck-rim': 'rgba(255, 255, 255, 0.09)',
  '--deck-hairline': 'rgba(255, 255, 255, 0.2)',
  '--deck-ink': '#ffffff',
  '--deck-ink-soft': '#e9e4ff',
  '--deck-on-folder': '#1c1405',
  '--deck-hint': '#7d88a0',
  '--deck-focus': '#a78bfa',
  '--deck-danger': '#ff9a9a',
  '--deck-menu-hover': 'rgba(111, 75, 240, 0.18)',
};

const LIGHT_DECK: Record<string, string> = {
  '--deck-nav': '#3f22b0',
  '--deck-folder': '#8a5200',
  '--deck-play': '#0f7045',
  '--deck-mat': '#edf0f7',
  '--deck-board': '#ffffff',
  '--deck-board-top': '#f8fafe',
  '--deck-key': '#eef1f7',
  '--deck-key-top': '#ffffff',
  '--deck-panel': '#f7f9fd',
  '--deck-panel-edge': '#778297',
  '--deck-rim': 'rgba(20, 24, 36, 0.14)',
  '--deck-hairline': 'rgba(20, 24, 36, 0.28)',
  '--deck-ink': '#141824',
  '--deck-ink-soft': '#2e3648',
  '--deck-on-folder': '#ffffff',
  '--deck-hint': '#556074',
  '--deck-focus': '#5b3bd6',
  '--deck-danger': '#a51e35',
  '--deck-menu-hover': 'rgba(91, 59, 214, 0.12)',
};

const DARK_SEMANTIC: Record<string, string> = {
  '--surface-raised': '#1c2231',
  '--surface-hover': '#232838',
  '--surface-emoji': '#241b30',
  '--surface-keycap': '#0e1118',
  '--surface-pad-end': '#141823',
  '--surface-meter': '#0b0e14',
  '--surface-window': '#0d0f14',
  '--text-soft': '#c2cbdd',
  '--text-dim': '#77839a',
  '--text-faint': '#6f7c94',
  '--text-quiet': '#9aa6bd',
  '--text-bright': '#dfe6f5',
  '--text-icon': '#cfd7e8',
  '--on-accent': '#ffffff',
  '--shadow-tint': '#000000',
  '--icon-hover': '#ffffff',
  '--accent-hover': '#8060ff',
  '--accent-text-bright': '#d9d0ff',
  '--focus-ring': '#a78bfa',
  '--danger-strong': '#ff9a9a',
  '--danger-text': '#ffb3bd',
  '--danger-text-muted': '#ffb0b0',
  '--danger-text-soft': '#ffc0c7',
  '--danger-text-bright': '#ffc0ca',
  '--danger-text-light': '#ffd0d7',
  '--warn-text': '#ffd888',
  '--warn-text-soft': '#e8d3a4',
  '--favorite': '#ffd45e',
  '--favorite-glow': '#ffce4d',
  '--scrollbar-thumb': '#333c50',
  '--scrollbar-thumb-hover': '#46516a',
  '--cover-fade': '#07090e',
  '--cover-art-bg': '#080a10',
  '--drop-backdrop': '#080a0f',
  '--dialog-backdrop': '#05070b',
  '--ambient-glow': 'rgba(39, 31, 83, 0.3)',
};

const LIGHT_CORE: Record<string, string> = {
  '--bg': '#f3f5fa',
  '--sidebar': '#eaeef6',
  '--surface': '#ffffff',
  '--surface-2': '#f1f4fa',
  '--surface-3': '#e0e5f0',
  '--text': '#141824',
  '--muted': '#556074',
  '--line': '#778297',
  '--accent': '#5b3bd6',
  '--accent-soft': '#ebe5ff',
  '--accent-text': '#4f30c7',
  '--danger': '#b42339',
  '--danger-soft': '#fdecef',
  '--ok': '#0f7045',
  '--ok-soft': '#e3f5ec',
  '--warn': '#8a5200',
};

const LIGHT_SEMANTIC: Record<string, string> = {
  '--surface-raised': '#ffffff',
  '--surface-hover': '#e8ecf5',
  '--surface-emoji': '#f1e9ff',
  '--surface-keycap': '#e7ebf4',
  '--surface-pad-end': '#eef1f8',
  '--surface-meter': '#dfe4ef',
  '--surface-window': '#f3f5fa',
  '--text-soft': '#2e3648',
  '--text-dim': '#4c586d',
  '--text-faint': '#566176',
  '--text-quiet': '#3c475b',
  '--text-bright': '#182033',
  '--text-icon': '#2d374b',
  '--on-accent': '#ffffff',
  '--shadow-tint': '#000000',
  '--icon-hover': '#141824',
  '--accent-hover': '#4d2fc4',
  '--accent-text-bright': '#3f22b3',
  '--focus-ring': '#5b3bd6',
  '--danger-strong': '#96182c',
  '--danger-text': '#a51e35',
  '--danger-text-muted': '#a12538',
  '--danger-text-soft': '#8f1b30',
  '--danger-text-bright': '#9c1c32',
  '--danger-text-light': '#7e1828',
  '--warn-text': '#7a4a00',
  '--warn-text-soft': '#6b4a12',
  '--favorite': '#8f5a00',
  '--favorite-glow': '#c98600',
  '--scrollbar-thumb': '#778297',
  '--scrollbar-thumb-hover': '#5f6a80',
  '--cover-fade': '#f7f9fd',
  '--cover-art-bg': '#ffffff',
  '--drop-backdrop': '#eef1f8',
  '--dialog-backdrop': '#1a2030',
  '--ambient-glow': 'rgba(91, 59, 214, 0.12)',
};

export type ThemeDefinition = {
  id: ThemeId;
  name: string;
  description: string;
  base: 'dark' | 'light';
  tokens: Record<string, string>;
};

export type ThemeSource = 'built-in' | 'user';

/** The small theme list the renderer needs for the Appearance cards. */
export type ThemeSummary = {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
  source: ThemeSource;
  swatches: Record<string, string>;
};

/** The active theme data for the token layer and the window background. */
export type ThemePayload = {
  id: string;
  css: string;
};

/** Accent picker state for the active theme in Settings → Appearance. */
export type ThemeAccentInfo = {
  themeId: string;
  themeName: string;
  accent: string;
  accentHex: string | null;
  originalAccent: string | null;
  originalAccentHex: string | null;
  sourceName: string | null;
  canReset: boolean;
};

/** Result of importing one .sbtheme file into a new custom theme. */
export type ThemeImportResult = {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
};

/** Result of exporting one theme to a .sbtheme file. */
export type ThemeExportResult = {
  path: string;
  id: string;
  name: string;
};

/** Result of deleting a custom theme, including the active theme after fallback. */
export type ThemeDeleteResult = {
  deletedId: string;
  deletedName: string;
  fellBack: boolean;
  activeId: string;
  active: ThemePayload;
};

export type ThemeInfoLike = {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
  source: ThemeSource;
  tokens: Record<string, string>;
};

const DARK_THEME: ThemeDefinition = {
  id: 'dark',
  name: 'Dark',
  description: 'The default dark look.',
  base: 'dark',
  tokens: { ...DARK_CORE, ...DARK_DECK, ...FONT_TOKENS, ...DARK_SEMANTIC },
};

const LIGHT_THEME: ThemeDefinition = {
  id: 'light',
  name: 'Light',
  description: 'Light surfaces with dark text.',
  base: 'light',
  tokens: { ...LIGHT_CORE, ...LIGHT_DECK, ...FONT_TOKENS, ...LIGHT_SEMANTIC },
};

export const THEMES: readonly ThemeDefinition[] = [DARK_THEME, LIGHT_THEME];

/** Every colour token a theme file may set; font tokens are inherited from the base. */
export const COLOR_TOKENS: readonly string[] = Object.keys(DARK_THEME.tokens).filter(
  (token) => !(token in FONT_TOKENS),
);

function isThemeId(value: unknown): value is ThemeId {
  return value === 'dark' || value === 'light';
}

export function resolveThemeId(value: unknown): ThemeId | null {
  return isThemeId(value) ? value : null;
}

/** Return one fixed theme choice to Default; false when it already was Default. */
export function resetThemeSetting(settings: { themeId: string }): boolean {
  if (settings.themeId === DEFAULT_THEME_ID) return false;
  settings.themeId = DEFAULT_THEME_ID;
  return true;
}

export function getTheme(value: unknown): ThemeDefinition {
  return value === 'light' ? LIGHT_THEME : DARK_THEME;
}

export function themeTokens(value: unknown): Record<string, string> {
  return { ...getTheme(value).tokens };
}

/** The generated token layer for a base and a complete token set. */
export function themeCssFor(base: 'dark' | 'light', tokens: Record<string, string>): string {
  const lines = Object.entries(tokens).map(([name, tokenValue]) => `  ${name}: ${tokenValue};`);
  lines.push(`  color-scheme: ${base};`);
  return `:root {\n${lines.join('\n')}\n}`;
}

/** The generated token layer that replaces the Default :root values. */
export function themeCss(value: unknown): string {
  const theme = getTheme(value);
  return themeCssFor(theme.base, theme.tokens);
}

/** The window background and boot data for the active theme. */
export function themePayload(value: unknown): { id: ThemeId; css: string } {
  const id = resolveThemeId(value) ?? DEFAULT_THEME_ID;
  return { id, css: themeCss(id) };
}

/** The boot payload and CSS layer for a built-in or resolved custom theme. */
export function themePayloadFor(theme: Pick<ThemeInfoLike, 'id' | 'base' | 'tokens'>): ThemePayload {
  return { id: theme.id, css: themeCssFor(theme.base, theme.tokens) };
}

/** The Appearance card data, including the colour swatch strip. */
export function themeSummaryFor(theme: ThemeInfoLike): ThemeSummary {
  const swatches: Record<string, string> = {};
  for (const token of THEME_SWATCH_TOKENS) swatches[token] = theme.tokens[token] ?? '';
  return {
    id: theme.id,
    name: theme.name,
    description: theme.description,
    base: theme.base,
    source: theme.source,
    swatches,
  };
}

export function themeBackground(value: unknown): string {
  return getTheme(value).tokens['--bg'];
}
