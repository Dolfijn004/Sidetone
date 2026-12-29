/**
 * Small theme IPC surface: list the available themes, read the active theme
 * payload, set the active theme, edit an accent on a saved copy, and import,
 * export or delete a theme. The blocking boot path uses the same resolver
 * through `theme:initial`.
 */
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import * as path from 'node:path';
import type { Library } from '../src/shared/helpers.js';
import { THEME_EXTENSION } from '../src/shared/theme-format.js';
import {
  MAX_THEME_CSS_SNIPPET_BYTES,
  type ThemeCssDeleteRequest,
  type ThemeCssDeleteResult,
  type ThemeCssEnabledRequest,
  type ThemeCssList,
  type ThemeCssRenameRequest,
  type ThemeCssSaveRequest,
  type ThemeCssSnippet,
} from '../src/shared/theme-css.js';
import {
  DEFAULT_THEME_ID,
  THEMES,
  themePayload,
  type ThemeAccentInfo,
  type ThemeDeleteResult,
  type ThemeDuplicateResult,
  type ThemeExportResult,
  type ThemeImportResponse,
  type ThemePayload,
  type ThemeSummary,
} from '../src/shared/themes.js';
import {
  THEME_FORMAT,
  THEME_VERSION,
  normalizeThemeColor,
  type ThemeAccentSource,
  type ThemeBase,
  type ThemeDocument,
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
  accentLockSource as resolveAccentLock,
  effectiveThemeTokens,
  type AccentLockSource,
} from '../src/shared/theme-effective.js';
import { themeContrastWarning } from '../src/shared/theme-editor.js';
import {
  activeThemeInfo,
  activeThemePayload,
  listThemeSummaries,
  resolveThemeInfo,
} from './theme-selection.js';
import {
  SAFE_MODE_CSS_BLOCK_MESSAGE,
  SAFE_MODE_THEME_BLOCK_MESSAGE,
  THEME_CSS_DISABLED_MESSAGE,
  type SessionMode,
} from '../src/shared/safe-mode.js';
import { createThemeManager } from './theme-management.js';
import { createThemeCssStore, type ThemeCssStore } from './theme-css.js';
import { createActionQueue, type ActionQueue, type ThemeService } from './theme-service.js';

export type ThemeIpcDeps = {
  service: ThemeService | null;
  getLibrary(): Library;
  persist(register?: boolean): Promise<string[]>;
  setWindowTheme(themeId: string): void;
  log(message: string): void;
  /** The window that owns the theme import and export dialogs. */
  getWin: () => BrowserWindow | null;
  /** Shared queue with profile restores, so theme edits and restores cannot interleave. */
  enqueue?: ActionQueue;
  /** Folder that holds themes and loose custom CSS snippets. */
  userData?: string;
  /** Shared snippet store so profiles and accent controls see the same state. */
  cssStore?: ThemeCssStore;
  /** Live safe-mode flags, including Escape entered during startup. */
  sessionMode?: () => SessionMode;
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
  version?: 1 | 2;
}): ThemeDocument {
  return {
    format: THEME_FORMAT,
    version: input.version ?? THEME_VERSION,
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    base: input.base,
    ...(input.accentFrom ? { accentFrom: input.accentFrom } : {}),
    tokens: input.tokens,
  } as ThemeDocument;
}

function safeExportName(name: string): string {
  const clean = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/g, '');
  if (!clean) return 'theme';
  // Windows reserves these device names even when they have an extension.
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean) ? `${clean}-theme` : clean;
}

export function registerThemeIpc(deps: ThemeIpcDeps): void {
  // Theme selection, accent edits and management share one queue so a card
  // click cannot overwrite the selection while an accent copy is saved or a
  // theme is deleted.
  const themeQueue = deps.enqueue ?? createActionQueue();
  const sessionMode = (): SessionMode =>
    deps.sessionMode?.() ?? { safeMode: false, themeCssDisabled: false };
  const isSafeMode = (): boolean => sessionMode().safeMode;
  const isCssSkipped = (): boolean => {
    const mode = sessionMode();
    return mode.safeMode || mode.themeCssDisabled;
  };
  const assertThemeWritable = (): void => {
    if (isSafeMode()) throw new Error(SAFE_MODE_THEME_BLOCK_MESSAGE);
  };
  const assertCssWritable = (): void => {
    if (isSafeMode()) throw new Error(SAFE_MODE_CSS_BLOCK_MESSAGE);
    if (isCssSkipped()) throw new Error(THEME_CSS_DISABLED_MESSAGE);
  };
  const cssStore =
    deps.cssStore ??
    createThemeCssStore({
      userData: deps.userData ?? app.getPath('userData'),
      log: deps.log,
    });
  const manager = createThemeManager({
    service: deps.service,
    getLibrary: deps.getLibrary,
    persist: deps.persist,
    setWindowTheme: deps.setWindowTheme,
    log: deps.log,
    enqueue: themeQueue,
    deleteThemeCss: (themeId) => cssStore.deleteForTheme(themeId),
  });
  const currentPayload = (): ThemePayload => {
    const mode = sessionMode();
    if (mode.safeMode) return themePayload(DEFAULT_THEME_ID);
    return activeThemePayload(deps.service, deps.getLibrary().settings.themeId, deps.log, {
      disableThemeCss: mode.themeCssDisabled,
    });
  };
  /** Strip skipped theme.css from a returned active payload while CSS is disabled. */
  const payloadForId = (themeId: string): ThemePayload =>
    activeThemePayload(deps.service, themeId, deps.log, { disableThemeCss: isCssSkipped() });
  const stripSkippedCss = <T extends { active?: ThemePayload }>(result: T): T => {
    if (!result || !result.active || !isCssSkipped()) return result;
    return { ...result, active: payloadForId(result.active.id) };
  };

  function accentLockedMessage(
    active: { name: string },
    action: string,
    source: AccentLockSource | null,
  ): string {
    if (source === 'snippet') {
      return `Theme "${active.name}" sets its accent in a custom CSS snippet, so the accent cannot be ${action} here. Turn off or edit the snippet first.`;
    }
    return `Theme "${active.name}" sets its accent in theme.css, so the accent cannot be ${action} here. Remove the accent overrides from theme.css first.`;
  }

  async function activeSnippetCss(themeId: string): Promise<string | null> {
    try {
      return await cssStore.activeCss(themeId);
    } catch (err) {
      deps.log(
        `[theme] could not read active custom CSS for ${themeId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  const currentAccentInfo = async (previewCss?: string): Promise<ThemeAccentInfo> => {
    if (isSafeMode()) {
      const dark = THEMES.find((theme) => theme.id === DEFAULT_THEME_ID) ?? THEMES[0];
      const accent = canonicalAccent(dark.tokens['--accent'] ?? '');
      return {
        themeId: DEFAULT_THEME_ID,
        themeName: dark.name,
        accent,
        accentHex: opaqueColorToHex(accent),
        originalAccent: null,
        originalAccentHex: null,
        sourceName: null,
        canReset: false,
        accentLocked: false,
      };
    }
    const library = deps.getLibrary();
    const active = activeThemeInfo(deps.service, library.settings.themeId, deps.log);
    const cssOff = isCssSkipped();
    const savedSnippetCss = cssOff ? null : await activeSnippetCss(active.id);
    const snippetCss = cssOff ? null : previewCss === undefined ? savedSnippetCss : previewCss;
    const effective = effectiveThemeTokens(
      active.tokens,
      cssOff ? undefined : active.themeCss,
      snippetCss ?? undefined,
    );
    const accent = canonicalAccent(effective['--accent']);
    const source = active.accentFrom ?? null;
    const originalAccent = source ? canonicalAccent(source.accent) : null;
    const sourceInfo = source ? resolveThemeInfo(deps.service, source.themeId) : null;
    const lock = cssOff ? null : resolveAccentLock(active.themeCss, snippetCss ?? undefined);
    const accentLocked = lock !== null;
    const builtIn = active.source === 'built-in';
    // A built-in's own designed colours never warn; user CSS overrides that
    // change its accent warn like a custom copy.
    const edited = builtIn && (
      effective['--accent'] !== active.tokens['--accent'] ||
      effective['--on-accent'] !== active.tokens['--on-accent']
    );
    const contrastWarning = themeContrastWarning(effective, { builtIn, edited });
    return {
      themeId: active.id,
      themeName: active.name,
      accent,
      accentHex: opaqueColorToHex(accent),
      originalAccent,
      originalAccentHex: originalAccent ? opaqueColorToHex(originalAccent) : null,
      sourceName: source ? sourceInfo?.name ?? source.themeId : null,
      canReset: Boolean(source) && !accentLocked && accent !== originalAccent,
      accentLocked,
      ...(lock === 'snippet' ? { accentLockSource: 'snippet' as const } : {}),
      ...(contrastWarning ? { contrastWarning } : {}),
    };
  };

  ipcMain.handle('themes:list', async (): Promise<ThemeSummary[]> => {
    const options = { safeMode: isSafeMode(), disableThemeCss: isCssSkipped() };
    const summaries = listThemeSummaries(deps.service, options);
    if (isCssSkipped()) return summaries;
    // Card swatches must show the colours the theme really shows on screen,
    // including the active custom CSS snippet of each theme.
    let snippetCss: Record<string, string>;
    try {
      snippetCss = await cssStore.activeCssByTheme();
    } catch (err) {
      deps.log(
        `[theme] could not read active custom CSS for the theme cards: ${err instanceof Error ? err.message : String(err)}`,
      );
      return summaries;
    }
    if (Object.keys(snippetCss).length === 0) return summaries;
    return listThemeSummaries(deps.service, { ...options, snippetCss });
  });
  ipcMain.handle('themes:getActive', (): ThemePayload => currentPayload());
  ipcMain.handle('themes:getAccent', (_event, previewCss?: unknown): Promise<ThemeAccentInfo> => {
    const preview =
      typeof previewCss === 'string' && Buffer.byteLength(previewCss, 'utf8') <= MAX_THEME_CSS_SNIPPET_BYTES
        ? previewCss
        : undefined;
    return currentAccentInfo(preview);
  });
  // Preload asks synchronously before the page first draws, so a custom theme
  // (or Light) applies through the same token layer without a dark flash.
  ipcMain.on('theme:initial', (event) => {
    event.returnValue = currentPayload();
  });

  let pendingImportPath: string | null = null;
  ipcMain.handle(
    'themes:import',
    async (_event, resolution?: unknown): Promise<ThemeImportResponse | null> => {
      assertThemeWritable();
      if (resolution !== undefined) {
        if (resolution !== 'replace' && resolution !== 'copy') {
          throw new Error('Choose Replace existing theme or Add as a copy.');
        }
        if (!pendingImportPath) {
          throw new Error('No theme import is waiting for a choice. Choose a .sbtheme file again.');
        }
        const pending = pendingImportPath;
        pendingImportPath = null;
        return manager.importTheme(pending, { resolution });
      }
      const win = deps.getWin();
      if (!win) throw new Error('Theme management is not available right now.');
      const picked = await dialog.showOpenDialog(win, {
        title: 'Import theme',
        buttonLabel: 'Import',
        filters: [{ name: 'Sidetone theme', extensions: [THEME_EXTENSION] }],
        properties: ['openFile'],
      });
      if (picked.canceled || !picked.filePaths[0]) return null;
      const sourcePath = picked.filePaths[0];
      pendingImportPath = null;
      const preview = await manager.inspectThemeImport(sourcePath);
      if (preview.conflict) {
        pendingImportPath = sourcePath;
        return {
          conflict: { ...preview.conflict, snippetCount: preview.snippetCount },
        };
      }
      return manager.importTheme(sourcePath);
    },
  );
  ipcMain.handle('themes:importCancel', (): void => {
    pendingImportPath = null;
  });

  ipcMain.handle('themes:export', async (_event, requested: unknown): Promise<ThemeExportResult | null> => {
    assertThemeWritable();
    const win = deps.getWin();
    if (!win) throw new Error('Theme management is not available right now.');
    const theme = resolveThemeInfo(deps.service, requested);
    if (!theme) throw new Error('This theme no longer exists.');
    const picked = await dialog.showSaveDialog(win, {
      title: 'Export theme',
      buttonLabel: 'Export',
      defaultPath: path.join(app.getPath('downloads'), `${safeExportName(theme.name)}.${THEME_EXTENSION}`),
      filters: [{ name: 'Sidetone theme', extensions: [THEME_EXTENSION] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    return manager.exportTheme(theme.id, picked.filePath);
  });

  ipcMain.handle('themes:delete', async (_event, requested: unknown): Promise<ThemeDeleteResult> => {
    assertThemeWritable();
    return stripSkippedCss(await manager.deleteTheme(requested));
  });

  ipcMain.handle(
    'themes:duplicate',
    async (_event, requested: unknown, name?: unknown): Promise<ThemeDuplicateResult> => {
      assertThemeWritable();
      return stripSkippedCss(await manager.duplicateTheme(requested, name));
    },
  );

  ipcMain.handle('themes:getEditor', async (_event, requested: unknown) => {
    assertThemeWritable();
    return manager.getThemeEditor(requested);
  });
  ipcMain.handle('themes:saveEditor', async (_event, requested: unknown) => {
    assertThemeWritable();
    return stripSkippedCss(await manager.saveThemeEditor(requested));
  });

  ipcMain.handle('themes:cssList', (_event, themeId: unknown): Promise<ThemeCssList> =>
    themeQueue(() => {
      if (isCssSkipped()) {
        return {
          themeId: typeof themeId === 'string' ? themeId : '',
          snippets: [],
          activeFile: null,
        };
      }
      return cssStore.list(themeId);
    }),
  );
  ipcMain.handle(
    'themes:cssLoad',
    (_event, themeId: unknown, file: unknown): Promise<ThemeCssSnippet> =>
      themeQueue(() => {
        assertCssWritable();
        return cssStore.load(themeId, file);
      }),
  );
  ipcMain.handle('themes:cssSave', (_event, request: unknown): Promise<ThemeCssSnippet> =>
    themeQueue(() => {
      assertCssWritable();
      return cssStore.save(request as ThemeCssSaveRequest);
    }),
  );
  ipcMain.handle('themes:cssRename', (_event, request: unknown): Promise<ThemeCssSnippet> =>
    themeQueue(() => {
      assertCssWritable();
      return cssStore.rename(request as ThemeCssRenameRequest);
    }),
  );
  ipcMain.handle('themes:cssSetEnabled', (_event, request: unknown): Promise<ThemeCssSnippet> =>
    themeQueue(() => {
      assertCssWritable();
      return cssStore.setEnabled(request as ThemeCssEnabledRequest);
    }),
  );
  ipcMain.handle(
    'themes:cssDelete',
    (_event, request: unknown): Promise<ThemeCssDeleteResult> =>
      themeQueue(() => {
        assertCssWritable();
        return cssStore.remove(request as ThemeCssDeleteRequest);
      }),
  );

  ipcMain.handle('themes:setActive', (_event, requested: unknown): Promise<ThemePayload> =>
    themeQueue(async () => {
      assertThemeWritable();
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
      return payloadForId(next.id);
    }),
  );

  ipcMain.handle('themes:setAccent', (_event, requested: unknown): Promise<ThemePayload> =>
    themeQueue(async () => {
      assertThemeWritable();
      const service = deps.service;
      if (!service) throw new Error('The theme service is not available.');
      // Validate the colour before creating or touching a theme file.
      const accent = normalizeAccentColor(requested);
      const library = deps.getLibrary();
      const active = activeThemeInfo(service, library.settings.themeId, deps.log);
      const cssOff = isCssSkipped();
      const snippetCss = cssOff ? null : await activeSnippetCss(active.id);
      const lock = cssOff ? null : resolveAccentLock(active.themeCss, snippetCss ?? undefined);
      if (lock) {
        throw new ThemeAccentError('ACCENT_LOCKED_BY_CSS', accentLockedMessage(active, 'changed', lock));
      }
      const effectiveActive = effectiveThemeTokens(
        active.tokens,
        cssOff ? undefined : active.themeCss,
        snippetCss ?? undefined,
      );
      const activeColors = colorTokensFrom(effectiveActive);
      const existingCopy = Boolean(active.accentFrom);
      const sourceThemeId = active.accentFrom?.themeId ?? active.id;
      const previousThemeId = library.settings.themeId;
      let copyId: string;
      let doc: ThemeDocument;
      let copyCss: { css: string } | undefined;

      if (existingCopy && active.accentFrom) {
        copyId = active.id;
        doc = buildThemeDoc({
          name: active.name,
          description: active.description,
          base: active.base,
          accentFrom: { ...active.accentFrom },
          tokens: deriveAccentTokens(activeColors, accent),
        });
      } else {
        const copyName = accentCopyName(
          active.name,
          service.listThemes().map((theme) => theme.name),
        );
        const sourceAccent = normalizeThemeColor(effectiveActive['--accent'] ?? '') ?? accent;
        doc = buildThemeDoc({
          name: copyName,
          description: `Custom accent copy of ${active.name}.`,
          base: active.base,
          accentFrom: { themeId: active.id, accent: sourceAccent },
          tokens: deriveAccentTokens(activeColors, accent),
          version: active.formatVersion === 2 ? 2 : 1,
        });
        copyId = await service.uniqueThemeId(copyName);
        if (!cssOff && active.themeCss !== undefined) copyCss = { css: active.themeCss };
      }

      const stored = await service.saveTheme(copyId, doc, copyCss);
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
      return payloadForId(stored.id);
    }),
  );

  ipcMain.handle('themes:resetAccent', (): Promise<ThemePayload> =>
    themeQueue(async () => {
      assertThemeWritable();
      const service = deps.service;
      if (!service) throw new Error('The theme service is not available.');
      const library = deps.getLibrary();
      const active = activeThemeInfo(service, library.settings.themeId, deps.log);
      if (!active.accentFrom) {
        throw new ThemeAccentError('NO_ORIGINAL_ACCENT', 'The active theme is not a custom accent copy.');
      }
      const cssOff = isCssSkipped();
      const snippetCss = cssOff ? null : await activeSnippetCss(active.id);
      const lock = cssOff ? null : resolveAccentLock(active.themeCss, snippetCss ?? undefined);
      if (lock) {
        throw new ThemeAccentError('ACCENT_LOCKED_BY_CSS', accentLockedMessage(active, 'restored', lock));
      }
      const effectiveActive = effectiveThemeTokens(
        active.tokens,
        cssOff ? undefined : active.themeCss,
        snippetCss ?? undefined,
      );
      const copyTokens = colorTokensFrom(active.tokens);
      const source = resolveThemeInfo(service, active.accentFrom.themeId);
      let nextTokens: Record<string, string>;
      let nextAccentFrom: ThemeAccentSource = { ...active.accentFrom };
      if (source) {
        const sourceSnippetCss = cssOff ? null : await activeSnippetCss(source.id);
        const effectiveSource = effectiveThemeTokens(
          source.tokens,
          cssOff ? undefined : source.themeCss,
          sourceSnippetCss ?? undefined,
        );
        nextTokens = { ...copyTokens };
        for (const token of ACCENT_DERIVED_TOKENS) {
          const value = effectiveSource[token];
          if (typeof value === 'string') nextTokens[token] = value;
        }
        const sourceAccent = normalizeThemeColor(effectiveSource['--accent'] ?? '');
        if (sourceAccent) nextAccentFrom = { ...nextAccentFrom, accent: sourceAccent };
      } else {
        nextTokens = deriveAccentTokens(colorTokensFrom(effectiveActive), active.accentFrom.accent);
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
      return payloadForId(stored.id);
    }),
  );
}
