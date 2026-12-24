/**
 * Small theme IPC surface: list the available themes, read the active theme
 * payload, set the active theme and edit an accent on a saved copy. The
 * blocking boot path uses the same resolver through `theme:initial`.
 */
import { ipcMain } from 'electron';
import type { Library } from '../src/shared/helpers.js';
import {
  themePayloadFor,
  type ThemeAccentInfo,
  type ThemePayload,
  type ThemeSummary,
} from '../src/shared/themes.js';
import {
  THEME_FORMAT,
  THEME_VERSION,
  normalizeThemeColor,
  type ThemeAccentSource,
  type ThemeBase,
  type ThemeDocumentV1,
} from '../src/shared/theme-format.js';
import {
  ACCENT_DERIVED_TOKENS,
  ThemeAccentError,
  accentCopyName,
  colorTokensFrom,
  deriveAccentTokens,
  normalizeAccentColor,
  opaqueColorToHex,
} from '../src/shared/theme-accent.js';
import {
  activeThemeInfo,
  activeThemePayload,
  listThemeSummaries,
  resolveThemeInfo,
} from './theme-selection.js';
import { createActionQueue, type ThemeService } from './theme-service.js';

export type ThemeIpcDeps = {
  service: ThemeService | null;
  getLibrary(): Library;
  persist(register?: boolean): Promise<string[]>;
  setWindowTheme(themeId: string): void;
  log(message: string): void;
};

function canonicalAccent(value: string | undefined): string {
  if (!value) return '';
  return normalizeThemeColor(value) ?? value;
}

function buildThemeDoc(input: {
  name: string;
  description: string;
  base: ThemeBase;
  tokens: Record<string, string>;
  accentFrom?: ThemeAccentSource;
}): ThemeDocumentV1 {
  return {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    base: input.base,
    ...(input.accentFrom ? { accentFrom: input.accentFrom } : {}),
    tokens: input.tokens,
  };
}

export function registerThemeIpc(deps: ThemeIpcDeps): void {
  // Theme selection and accent edits share one queue so a card click cannot
  // overwrite the selection while an accent copy is being saved.
  const themeQueue = createActionQueue();
  const currentPayload = (): ThemePayload =>
    activeThemePayload(deps.service, deps.getLibrary().settings.themeId, deps.log);

  const currentAccentInfo = (): ThemeAccentInfo => {
    const library = deps.getLibrary();
    const active = activeThemeInfo(deps.service, library.settings.themeId, deps.log);
    const accent = canonicalAccent(active.tokens['--accent']);
    const source = active.accentFrom ?? null;
    const originalAccent = source ? canonicalAccent(source.accent) : null;
    const sourceInfo = source ? resolveThemeInfo(deps.service, source.themeId) : null;
    return {
      themeId: active.id,
      themeName: active.name,
      accent,
      accentHex: opaqueColorToHex(accent),
      originalAccent,
      originalAccentHex: originalAccent ? opaqueColorToHex(originalAccent) : null,
      sourceName: source ? sourceInfo?.name ?? source.themeId : null,
      canReset: Boolean(source) && accent !== originalAccent,
    };
  };

  ipcMain.handle('themes:list', (): ThemeSummary[] => listThemeSummaries(deps.service));
  ipcMain.handle('themes:getActive', (): ThemePayload => currentPayload());
  ipcMain.handle('themes:getAccent', (): ThemeAccentInfo => currentAccentInfo());
  // Preload asks synchronously before the page first draws, so a custom theme
  // (or Light) applies through the same token layer without a dark flash.
  ipcMain.on('theme:initial', (event) => {
    event.returnValue = currentPayload();
  });

  ipcMain.handle('themes:setActive', (_event, requested: unknown): Promise<ThemePayload> =>
    themeQueue(async () => {
      const library = deps.getLibrary();
      const next = activeThemeInfo(deps.service, requested, deps.log);
      const previous = library.settings.themeId;
      if (previous !== next.id) {
        library.settings.themeId = next.id;
        try {
          await deps.persist(false);
        } catch (err) {
          // Keep main and the window in step with the library file on a failed write.
          library.settings.themeId = previous;
          throw err;
        }
      }
      deps.setWindowTheme(next.id);
      return themePayloadFor(next);
    }),
  );

  ipcMain.handle('themes:setAccent', (_event, requested: unknown): Promise<ThemePayload> =>
    themeQueue(async () => {
      const service = deps.service;
      if (!service) throw new Error('The theme service is not available.');
      // Validate the colour before creating or touching a theme file.
      const accent = normalizeAccentColor(requested);
      const library = deps.getLibrary();
      const active = activeThemeInfo(service, library.settings.themeId, deps.log);
      const existingCopy = Boolean(active.accentFrom);
      const sourceThemeId = active.accentFrom?.themeId ?? active.id;
      const previousThemeId = library.settings.themeId;
      let copyId: string;
      let doc: ThemeDocumentV1;

      if (existingCopy && active.accentFrom) {
        copyId = active.id;
        doc = buildThemeDoc({
          name: active.name,
          description: active.description,
          base: active.base,
          accentFrom: { ...active.accentFrom },
          tokens: deriveAccentTokens(colorTokensFrom(active.tokens), accent),
        });
      } else {
        const copyName = accentCopyName(
          active.name,
          service.listThemes().map((theme) => theme.name),
        );
        const sourceAccent = normalizeThemeColor(active.tokens['--accent'] ?? '') ?? accent;
        doc = buildThemeDoc({
          name: copyName,
          description: `Custom accent copy of ${active.name}.`,
          base: active.base,
          accentFrom: { themeId: active.id, accent: sourceAccent },
          tokens: deriveAccentTokens(colorTokensFrom(active.tokens), accent),
        });
        copyId = await service.uniqueThemeId(copyName);
      }

      const stored = await service.saveTheme(copyId, doc);
      if (previousThemeId !== copyId) {
        library.settings.themeId = copyId;
        try {
          await deps.persist(false);
        } catch (err) {
          library.settings.themeId = previousThemeId;
          await service.deleteTheme(copyId).catch(() => false);
          throw err;
        }
      }
      deps.setWindowTheme(stored.id);
      deps.log(
        existingCopy
          ? `[theme] accent ${accent} saved in ${copyId}`
          : `[theme] created ${copyId} from ${sourceThemeId} with accent ${accent}`,
      );
      return themePayloadFor(stored);
    }),
  );

  ipcMain.handle('themes:resetAccent', (): Promise<ThemePayload> =>
    themeQueue(async () => {
      const service = deps.service;
      if (!service) throw new Error('The theme service is not available.');
      const library = deps.getLibrary();
      const active = activeThemeInfo(service, library.settings.themeId, deps.log);
      if (!active.accentFrom) {
        throw new ThemeAccentError('NO_ORIGINAL_ACCENT', 'The active theme is not a custom accent copy.');
      }
      const copyTokens = colorTokensFrom(active.tokens);
      const source = resolveThemeInfo(service, active.accentFrom.themeId);
      let nextTokens: Record<string, string>;
      let nextAccentFrom: ThemeAccentSource = { ...active.accentFrom };
      if (source) {
        nextTokens = { ...copyTokens };
        for (const token of ACCENT_DERIVED_TOKENS) {
          const value = source.tokens[token];
          if (typeof value === 'string') nextTokens[token] = value;
        }
        const sourceAccent = normalizeThemeColor(source.tokens['--accent'] ?? '');
        if (sourceAccent) nextAccentFrom = { ...nextAccentFrom, accent: sourceAccent };
      } else {
        nextTokens = deriveAccentTokens(copyTokens, active.accentFrom.accent);
      }
      const stored = await service.saveTheme(
        active.id,
        buildThemeDoc({
          name: active.name,
          description: active.description,
          base: active.base,
          accentFrom: nextAccentFrom,
          tokens: nextTokens,
        }),
      );
      deps.setWindowTheme(stored.id);
      deps.log(`[theme] restored the original accent in ${active.id}`);
      return themePayloadFor(stored);
    }),
  );
}
