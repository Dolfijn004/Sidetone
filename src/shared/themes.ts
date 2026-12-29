/**
 * Built-in Sidetone themes.
 *
 * A theme is a complete set of the same colour and font tokens as the Default
 * :root block in src/styles.css. The app writes the active theme to a generated
 * <style id="sidetone-theme-tokens"> layer, so component CSS only reads tokens.
 */

export type ThemeId =
  | 'dark'
  | 'light'
  | 'midnight'
  | 'graphite'
  | 'forest'
  | 'amber'
  | 'ember'
  | 'lagoon'
  | 'aurora'
  | 'rosewood'
  | 'paper'
  | 'sky';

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

/** The small theme list the renderer needs for the Themes panel cards. */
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

/** Accent picker state for the active theme in the Themes panel. */
export type ThemeAccentInfo = {
  themeId: string;
  themeName: string;
  accent: string;
  accentHex: string | null;
  originalAccent: string | null;
  originalAccentHex: string | null;
  sourceName: string | null;
  canReset: boolean;
  /** True when theme.css or the active custom CSS snippet overrides accent tokens. */
  accentLocked: boolean;
  /** Set only when a loose custom CSS snippet, not theme.css, holds the lock. */
  accentLockSource?: 'snippet';
  /**
   * English contrast warning when text on the accent is below 2:1.
   * Built-in designed colours never warn unless edited or overridden by CSS.
   */
  contrastWarning?: string;
};

/** How an import resolves a clash with an existing custom theme. */
export type ThemeImportResolution = 'replace' | 'copy';

/** What import did: add a new name, add a free copy, or replace an existing theme. */
export type ThemeImportAction = 'added' | 'copied' | 'replaced';

/** Conflict details shown when a file matches an existing custom theme by name or id. */
export type ThemeImportConflict = {
  importedName: string;
  /** Source id from the file; empty for older files without an id. */
  importedId: string;
  existingId: string;
  existingName: string;
  idConflict: boolean;
  nameConflict: boolean;
  /** Free name used by Add as a copy, for example Harbor (2). */
  suggestedName: string;
  snippetCount: number;
};

/** Result of importing one .sbtheme file. */
export type ThemeImportResult = {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
  /** Number of CSS snippets imported with this theme. */
  snippetCount?: number;
  /** Added under a free name, added as a copy, or replaced an existing theme. */
  resolution?: ThemeImportAction;
};

/** First import call result: a finished import or a conflict that needs a choice. */
export type ThemeImportResponse = ThemeImportResult | { conflict: ThemeImportConflict };

/** Result of duplicating a theme into a new custom copy. */
export type ThemeDuplicateResult = ThemeImportResult & {
  /** The new copy is the active theme after the duplicate. */
  active: ThemePayload;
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

/** Editor model for one theme: its 71 colour values plus the base theme values. */
export type ThemeEditorInfo = {
  themeId: string;
  source: ThemeSource;
  name: string;
  description: string;
  base: 'dark' | 'light';
  baseName: string;
  /** Suggested name when saving a built-in theme as a custom copy. */
  copyName: string;
  /** Editable values for every token (#rrggbb, or #rrggbbaa when translucent). */
  values: Record<string, string>;
  /** Reset targets for every token (#rrggbb, or #rrggbbaa when translucent). */
  baseValues: Record<string, string>;
  /** Stored colour overrides used to resolve the live preview. */
  overrides: Record<string, string>;
  /** Validated theme.css of a version 2 folder theme, so previews keep its overrides. */
  themeCss?: string;
};

/** Request from the theme editor page to save its colours and metadata. */
export type ThemeEditorSaveRequest = {
  themeId: string;
  name?: string;
  description?: string;
  tokens: Record<string, string>;
  /** Colour tokens the user changed; untouched stored values (such as alpha) stay as they are. */
  changedTokens?: string[];
};

/** Result of saving the theme editor; a built-in theme becomes a custom copy. */
export type ThemeEditorSaveResult = {
  id: string;
  name: string;
  description: string;
  created: boolean;
  active: ThemePayload;
};

export type ThemeInfoLike = {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
  source: ThemeSource;
  tokens: Record<string, string>;
  /** Validated CSS from a version 2 folder theme's theme.css, when present. */
  themeCss?: string;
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

type ExtraThemeId = Exclude<ThemeId, 'dark' | 'light'>;

type CoreColorToken = (typeof CORE_COLOR_TOKENS)[number];

type BuiltInThemeSpec = {
  id: ExtraThemeId;
  name: string;
  description: string;
  base: 'dark' | 'light';
  /** Complete core palette; shared semantic and deck tokens are derived below. */
  core: Record<CoreColorToken, string>;
};

/**
 * Extra built-in themes. Add a new theme here with a core palette; the shared
 * semantic, deck and accent tokens are derived from it, so every theme keeps
 * the same full token set as Dark and Light.
 */
const EXTRA_THEME_SPECS: readonly BuiltInThemeSpec[] = [
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Calm dark blue for late-night work.',
    base: 'dark',
    core: {
      '--bg': '#0b1020',
      '--sidebar': '#0e1528',
      '--surface': '#131c33',
      '--surface-2': '#1a2542',
      '--surface-3': '#233254',
      '--text': '#e8eefc',
      '--muted': '#9aa9c8',
      '--line': '#2a3a5c',
      '--accent': '#3d6fe0',
      '--accent-soft': '#162447',
      '--accent-text': '#9dbcff',
      '--danger': '#ff7b8f',
      '--danger-soft': '#351924',
      '--ok': '#4fd8a8',
      '--ok-soft': '#0f2a28',
      '--warn': '#ffd166',
    },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    description: 'Neutral dark grey without distracting colours.',
    base: 'dark',
    core: {
      '--bg': '#101113',
      '--sidebar': '#15171a',
      '--surface': '#1c1f24',
      '--surface-2': '#24282e',
      '--surface-3': '#30353d',
      '--text': '#eceef2',
      '--muted': '#a1a8b3',
      '--line': '#333a44',
      '--accent': '#2e6fd0',
      '--accent-soft': '#1d2a42',
      '--accent-text': '#a8c3ff',
      '--danger': '#ff7e8c',
      '--danger-soft': '#341a20',
      '--ok': '#4bd6a3',
      '--ok-soft': '#142a24',
      '--warn': '#ffd166',
    },
  },
  {
    id: 'forest',
    name: 'Forest',
    description: 'Calm deep green with soft green accents.',
    base: 'dark',
    core: {
      '--bg': '#0a120e',
      '--sidebar': '#0d1712',
      '--surface': '#122019',
      '--surface-2': '#182a21',
      '--surface-3': '#21392d',
      '--text': '#e6f2ea',
      '--muted': '#99b3a3',
      '--line': '#274034',
      '--accent': '#2e9e6b',
      '--accent-soft': '#123023',
      '--accent-text': '#8bdcb4',
      '--danger': '#ff7f86',
      '--danger-soft': '#321b1c',
      '--ok': '#57d89b',
      '--ok-soft': '#102a1f',
      '--warn': '#f4d06f',
    },
  },
  {
    id: 'amber',
    name: 'Amber',
    description: 'Warm dark brown with amber accents.',
    base: 'dark',
    core: {
      '--bg': '#171008',
      '--sidebar': '#1e150b',
      '--surface': '#271c10',
      '--surface-2': '#332517',
      '--surface-3': '#443220',
      '--text': '#f7ebd9',
      '--muted': '#c4ad90',
      '--line': '#513c25',
      '--accent': '#b35c1e',
      '--accent-soft': '#3a2412',
      '--accent-text': '#ffc58f',
      '--danger': '#ff7a7a',
      '--danger-soft': '#3a1c17',
      '--ok': '#8fd18a',
      '--ok-soft': '#1b2f18',
      '--warn': '#ffd166',
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm dark red with a subdued glow.',
    base: 'dark',
    core: {
      '--bg': '#160c10',
      '--sidebar': '#1d1016',
      '--surface': '#27151d',
      '--surface-2': '#331b25',
      '--surface-3': '#442532',
      '--text': '#f8e8ec',
      '--muted': '#c9a6b0',
      '--line': '#57313f',
      '--accent': '#c4405a',
      '--accent-soft': '#3d1b27',
      '--accent-text': '#ffb1be',
      '--danger': '#ff6f7f',
      '--danger-soft': '#3d171d',
      '--ok': '#75d6a4',
      '--ok-soft': '#163023',
      '--warn': '#ffd27a',
    },
  },
  {
    id: 'lagoon',
    name: 'Lagoon',
    description: 'Colourful dark turquoise with bright accents.',
    base: 'dark',
    core: {
      '--bg': '#071417',
      '--sidebar': '#0a1b1f',
      '--surface': '#0e252a',
      '--surface-2': '#143238',
      '--surface-3': '#1c454d',
      '--text': '#e4f6f7',
      '--muted': '#8fb8bd',
      '--line': '#23515a',
      '--accent': '#0891a8',
      '--accent-soft': '#0d3038',
      '--accent-text': '#7de4f2',
      '--danger': '#ff7f8f',
      '--danger-soft': '#321d22',
      '--ok': '#5ad9b0',
      '--ok-soft': '#0e2d29',
      '--warn': '#f7d06f',
    },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    description: 'Colourful purple with green and violet accents.',
    base: 'dark',
    core: {
      '--bg': '#0e0b1a',
      '--sidebar': '#131024',
      '--surface': '#1a1630',
      '--surface-2': '#231d40',
      '--surface-3': '#302856',
      '--text': '#eeeafc',
      '--muted': '#b1a8cf',
      '--line': '#40366b',
      '--accent': '#7b5cff',
      '--accent-soft': '#2a2352',
      '--accent-text': '#c3b5ff',
      '--danger': '#ff7f9a',
      '--danger-soft': '#361c2b',
      '--ok': '#52e0b3',
      '--ok-soft': '#112e29',
      '--warn': '#ffd06b',
    },
  },
  {
    id: 'rosewood',
    name: 'Rosewood',
    description: 'Warm dark plum with soft rose accents.',
    base: 'dark',
    core: {
      '--bg': '#160d13',
      '--sidebar': '#1d1119',
      '--surface': '#281722',
      '--surface-2': '#351f2d',
      '--surface-3': '#472b3d',
      '--text': '#f8eaf0',
      '--muted': '#cba7b7',
      '--line': '#5b394c',
      '--accent': '#b4537c',
      '--accent-soft': '#3c1d2e',
      '--accent-text': '#ffb3d0',
      '--danger': '#ff7587',
      '--danger-soft': '#3b1a22',
      '--ok': '#7bd4a9',
      '--ok-soft': '#163025',
      '--warn': '#f5cf73',
    },
  },
  {
    id: 'paper',
    name: 'Paper',
    description: 'Light warm paper with dark text and brown accents.',
    base: 'light',
    core: {
      '--bg': '#f6f1e7',
      '--sidebar': '#efe7d9',
      '--surface': '#fffdf8',
      '--surface-2': '#f5efe3',
      '--surface-3': '#e7dece',
      '--text': '#231c14',
      '--muted': '#6b5d4d',
      '--line': '#7d6e5c',
      '--accent': '#9a4b1f',
      '--accent-soft': '#f3e1d2',
      '--accent-text': '#7f3a15',
      '--danger': '#a52a2a',
      '--danger-soft': '#f9e4e1',
      '--ok': '#256b45',
      '--ok-soft': '#e1f0e5',
      '--warn': '#7a4a00',
    },
  },
  {
    id: 'sky',
    name: 'Sky',
    description: 'Light cool blue with bright blue accents.',
    base: 'light',
    core: {
      '--bg': '#eef4fa',
      '--sidebar': '#e4edf7',
      '--surface': '#ffffff',
      '--surface-2': '#edf3fa',
      '--surface-3': '#d8e4f2',
      '--text': '#142033',
      '--muted': '#4f6077',
      '--line': '#687c96',
      '--accent': '#1d63b8',
      '--accent-soft': '#dfeafb',
      '--accent-text': '#16539f',
      '--danger': '#ad2437',
      '--danger-soft': '#fbe7ea',
      '--ok': '#0e6b4e',
      '--ok-soft': '#dff2ea',
      '--warn': '#7a4a00',
    },
  },
];

function hexChannels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function mixHex(from: string, to: string, amount: number): string {
  const a = hexChannels(from);
  const b = hexChannels(to);
  return `#${a
    .map((channel, index) =>
      Math.round(channel + (b[index] - channel) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function accentLuminance(hex: string): number {
  const channels = hexChannels(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function buildExtraTheme(spec: BuiltInThemeSpec): ThemeDefinition {
  const shared = spec.base === 'dark' ? DARK_CORE : LIGHT_CORE;
  const deck = spec.base === 'dark' ? DARK_DECK : LIGHT_DECK;
  const semantic = spec.base === 'dark' ? DARK_SEMANTIC : LIGHT_SEMANTIC;
  const core = spec.core;
  const accent = core['--accent'];
  const onAccent = accentLuminance(accent) > 0.179 ? '#000000' : '#ffffff';
  // Hover moves away from the text colour so button text stays readable on hover.
  const hoverTarget = onAccent === '#ffffff' ? '#000000' : '#ffffff';
  const accentHover = mixHex(accent, hoverTarget, onAccent === '#ffffff' ? 0.14 : 0.18);
  const accentRgb = hexChannels(accent).join(', ');
  const color = (token: CoreColorToken): string => core[token];
  const tokens: Record<string, string> = {
    ...shared,
    ...deck,
    ...semantic,
    ...core,
    ...FONT_TOKENS,
    '--on-accent': onAccent,
    '--accent-hover': accentHover,
    '--accent-text-bright': color('--accent-text'),
    '--focus-ring': color('--accent-text'),
    '--text-dim': mixHex(color('--muted'), color('--text'), 0.15),
    '--text-faint': mixHex(color('--muted'), color('--text'), 0.1),
    '--icon-hover': spec.base === 'dark' ? '#ffffff' : color('--text'),
    '--surface-raised': spec.base === 'dark' ? color('--surface-2') : color('--surface'),
    '--surface-hover': color('--surface-3'),
    '--surface-emoji': color('--surface-2'),
    '--surface-keycap': color('--sidebar'),
    '--surface-pad-end': color('--surface'),
    '--surface-meter': color('--bg'),
    '--surface-window': color('--bg'),
    '--scrollbar-thumb': color('--line'),
    '--scrollbar-thumb-hover': spec.base === 'dark' ? color('--surface-3') : color('--muted'),
    '--cover-fade': color('--bg'),
    '--cover-art-bg': spec.base === 'dark' ? color('--bg') : color('--surface'),
    '--drop-backdrop': spec.base === 'dark' ? color('--bg') : color('--sidebar'),
    '--dialog-backdrop': spec.base === 'dark' ? color('--bg') : color('--text'),
    '--ambient-glow': `rgba(${accentRgb}, ${spec.base === 'dark' ? 0.22 : 0.12})`,
    '--deck-mat': color('--bg'),
    '--deck-board': color('--bg'),
    '--deck-board-top': color('--sidebar'),
    '--deck-key': color('--sidebar'),
    '--deck-key-top': color('--surface'),
    '--deck-panel': color('--sidebar'),
    '--deck-panel-edge': color('--line'),
    '--deck-nav': accent,
    '--deck-play': color('--ok'),
    '--deck-ink': color('--text'),
    '--deck-ink-soft': color('--text'),
    '--deck-hint': color('--muted'),
    '--deck-focus': color('--accent-text'),
    '--deck-danger': color('--danger'),
    '--deck-menu-hover': `rgba(${accentRgb}, 0.18)`,
  };
  return {
    id: spec.id,
    name: spec.name,
    description: spec.description,
    base: spec.base,
    tokens,
  };
}

export const THEMES: readonly ThemeDefinition[] = [
  DARK_THEME,
  LIGHT_THEME,
  ...EXTRA_THEME_SPECS.map(buildExtraTheme),
];

/** Every colour token a theme file may set; font tokens are inherited from the base. */
export const COLOR_TOKENS: readonly string[] = Object.keys(DARK_THEME.tokens).filter(
  (token) => !(token in FONT_TOKENS),
);

const BUILTIN_THEME_IDS: ReadonlySet<string> = new Set(THEMES.map((theme) => theme.id));

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && BUILTIN_THEME_IDS.has(value);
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
  return THEMES.find((theme) => theme.id === value) ?? DARK_THEME;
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
export function themePayloadFor(
  theme: Pick<ThemeInfoLike, 'id' | 'base' | 'tokens'> & { themeCss?: string },
): ThemePayload {
  const baseCss = themeCssFor(theme.base, theme.tokens);
  return {
    id: theme.id,
    css: theme.themeCss ? `${baseCss}\n${theme.themeCss}` : baseCss,
  };
}

/** The Themes panel card data, including the colour swatch strip. */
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
