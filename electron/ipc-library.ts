import { app, clipboard, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { normalizeSettings, normalizeSound, type NormalizeSettingsOptions } from './library-state.js';
import { libraryTagList, mergeTagLists } from '../src/shared/tags.js';
import { syncCollectionColors } from '../src/shared/pad-color.js';
import type { Settings, Sound } from '../src/shared/helpers.js';
import { themeBackground } from '../src/shared/themes.js';
import type { ThemeService, ActionQueue } from './theme-service.js';
import type { ThemeCssStore } from './theme-css.js';
import type { SessionMode } from '../src/shared/safe-mode.js';
import { registerCableIpc } from './ipc-library-cable.js';
import { registerDeckIpc } from './ipc-library-deck.js';
import { registerDeleteIpc } from './ipc-library-delete.js';
import { registerProfileIpc } from './ipc-library-profile.js';
import { registerPackIpc } from './ipc-library-pack.js';
import {
  AUDIO_EXT,
  autoBackupsDir,
  coversDir,
  ensureDirs,
  getDeck,
  getLastHotkeyFailures,
  getLibrary,
  getLibraryRevision,
  getWin,
  log,
  logPath,
  missingSoundIds,
  setLibrary,
  soundHashes,
  soundsDir,
  storeBuffer,
  writeLibrarySync,
} from './ipc-library-store.js';

export type LibraryIpcDeps = {
  persist(register?: boolean): Promise<string[]>;
  applyLoginItem(): void;
  updateTrayMenu(): void;
  showWindow(): void;
  ensureLinuxSink(): Promise<string>;
  linuxFuseReport(): Promise<{ present: boolean; hint: string }>;
  diagnosticsReport(devices: unknown): string;
  scanSoundsFolder(): Promise<Sound[]>;
  /** Main passes the theme service, so present custom theme ids stay valid. */
  isThemeAvailable?(themeId: string): boolean;
  /** Main resolves a custom theme's `--bg`; falls back to the built-in palette. */
  themeBackground?(themeId: string): string;
  /** Main passes the theme service so profile restores carry custom themes. */
  getThemeService: () => ThemeService | null;
  /** Main passes the shared snippet store so profiles and backups carry custom CSS. */
  getThemeCssStore?: () => ThemeCssStore | null;
  /** Shared queue with theme IPC so restores and theme edits run one at a time. */
  enqueueTheme: ActionQueue;
  /** Live session flags, including safe mode entered with Escape during startup. */
  sessionMode?: () => SessionMode;
};

export function registerLibraryIpc(deps: LibraryIpcDeps): void {
  const {
    persist,
    applyLoginItem,
    updateTrayMenu,
    showWindow,
    ensureLinuxSink,
    linuxFuseReport,
    diagnosticsReport,
    scanSoundsFolder,
    isThemeAvailable,
    themeBackground: themeBackgroundFor,
  } = deps;
  const themeOptions: NormalizeSettingsOptions = isThemeAvailable ? { isThemeAvailable } : {};
  const sessionMode = (): SessionMode =>
    deps.sessionMode?.() ?? { safeMode: false, themeCssDisabled: false };

  ipcMain.handle('library:get', () => getLibrary());
  const setWindowTheme = (themeId: string): void => {
    const win = getWin();
    if (win && typeof win.setBackgroundColor === 'function') {
      win.setBackgroundColor((themeBackgroundFor ?? themeBackground)(themeId));
    }
  };

  registerDeckIpc({ getDeck, getLibrary, getWin, persist, ensureDirs, storeBuffer, log });

  // Hotkey and FUSE diagnostics stay in the core: the plan keeps window and
  // diagnostic handlers here.
  ipcMain.handle('library:hotkeyFailures', () => getLastHotkeyFailures());
  ipcMain.handle('env:fuse', () => linuxFuseReport());

  registerCableIpc({ ensureLinuxSink, log });
  ipcMain.handle('library:refresh', async () => {
    const added = await scanSoundsFolder();
    return { added, missing: missingSoundIds() };
  });

  // The renderer never sends the whole library: it patches one sound, the settings or the
  // scene list at a time, so additions made here (watcher, imports, links) can never be
  // overwritten by a stale snapshot.
  ipcMain.handle('library:patchSound', async (_event, incoming: unknown) => {
    const sound = normalizeSound((incoming ?? {}) as Partial<Sound>);
    const library = getLibrary();
    const index = library.sounds.findIndex((entry) => entry.id === sound.id);
    if (index < 0) return { hotkeyFailures: getLastHotkeyFailures() };
    const previous = library.sounds[index];
    library.sounds[index] = sound;
    // A tag that arrives on a sound always joins the library tag list.
    library.tags = mergeTagLists(library.tags, sound.tags);
    return { hotkeyFailures: await persist(previous.hotkey !== sound.hotkey) };
  });

  ipcMain.handle('library:patchSettings', async (_event, incoming: unknown) => {
    if (sessionMode().safeMode) {
      // Safe mode never changes the saved theme or settings.
      return { hotkeyFailures: getLastHotkeyFailures() };
    }
    const next = normalizeSettings((incoming ?? {}) as Partial<Settings>, (message) => log(message), themeOptions);
    const library = getLibrary();
    const panicChanged = next.panicHotkey !== library.settings.panicHotkey;
    const showChanged = next.showHotkey !== library.settings.showHotkey;
    const recordChanged = next.recordHotkey !== library.settings.recordHotkey;
    const loginChanged = next.openAtLogin !== library.settings.openAtLogin;
    const themeChanged = next.themeId !== library.settings.themeId;
    library.settings = next;
    if (loginChanged) applyLoginItem();
    if (themeChanged) setWindowTheme(next.themeId);
    updateTrayMenu();
    return { hotkeyFailures: await persist(panicChanged || showChanged || recordChanged) };
  });

  ipcMain.handle('library:setScenes', async (_event, incoming: unknown) => {
    const library = getLibrary();
    library.scenes = Array.isArray(incoming)
      ? incoming.filter((scene): scene is string => typeof scene === 'string')
      : [];
    library.collectionColors = syncCollectionColors(library.scenes, library.collectionColors);
    return { hotkeyFailures: await persist(false) };
  });

  ipcMain.handle('library:setCollectionColors', async (_event, incoming: unknown) => {
    const library = getLibrary();
    library.collectionColors = syncCollectionColors(library.scenes, incoming);
    return { hotkeyFailures: await persist(false) };
  });

  ipcMain.handle('library:setTags', async (_event, incoming: unknown) => {
    const library = getLibrary();
    // Keep any tag that a sound still carries, so the list never loses it.
    library.tags = libraryTagList(incoming, library.sounds);
    return { hotkeyFailures: await persist(false) };
  });

  registerPackIpc({
    getLibrary,
    getWin,
    persist,
    soundsDir,
    coversDir,
    log,
    storeBuffer,
  });

  registerProfileIpc({
    getLibrary,
    setLibrary,
    getWin,
    getDeck,
    getLastHotkeyFailures,
    persist,
    applyLoginItem,
    updateTrayMenu,
    autoBackupsDir,
    soundsDir,
    coversDir,
    log,
    audioExt: AUDIO_EXT,
    soundHashes,
    storeBuffer,
    isThemeAvailable,
    themeBackground: themeBackgroundFor,
    getThemeService: deps.getThemeService,
    getThemeCssStore: deps.getThemeCssStore,
    enqueueTheme: deps.enqueueTheme,
    isSafeMode: () => sessionMode().safeMode,
  });

  // The window handler stays in the core, as the plan keeps the window here.
  ipcMain.handle('window:show', () => {
    showWindow();
  });

  registerDeleteIpc({
    getLibrary,
    getLibraryRevision,
    getLastHotkeyFailures,
    persist,
    soundHashes,
    soundsDir,
  });

  // Last-chance save on window close: sendSync because the renderer is unloading.
  ipcMain.on('library:flushSync', (event, payload: unknown) => {
    if (sessionMode().safeMode) {
      event.returnValue = true;
      return;
    }
    try {
      const value = (payload ?? {}) as {
        sounds?: unknown;
        deletedIds?: unknown;
        settings?: unknown;
        scenes?: unknown;
        collectionColors?: unknown;
        tags?: unknown;
      };
      const library = getLibrary();
      if (Array.isArray(value.deletedIds)) {
        const ids = new Set(value.deletedIds.map((id) => String(id)));
        for (const sound of library.sounds) {
          if (!ids.has(sound.id) || !sound.file) continue;
          try {
            // The app is closing and sendSync cannot await the Recycle Bin API.
            fs.unlinkSync(path.join(soundsDir(), path.basename(sound.file)));
          } catch {
            /* already gone */
          }
        }
        library.sounds = library.sounds.filter((sound) => !ids.has(sound.id));
      }
      if (Array.isArray(value.sounds)) {
        for (const raw of value.sounds) {
          const sound = normalizeSound((raw ?? {}) as Partial<Sound>);
          const index = library.sounds.findIndex((entry) => entry.id === sound.id);
          if (index >= 0) library.sounds[index] = sound;
        }
      }
      if (value.settings && typeof value.settings === 'object') {
        library.settings = normalizeSettings(
          value.settings as Partial<Settings>,
          (message) => log(message),
          themeOptions,
        );
      }
      if (Array.isArray(value.scenes)) {
        library.scenes = value.scenes.filter((scene): scene is string => typeof scene === 'string');
      }
      if (value.collectionColors !== undefined) {
        library.collectionColors = syncCollectionColors(library.scenes, value.collectionColors);
      } else {
        library.collectionColors = syncCollectionColors(library.scenes, library.collectionColors);
      }
      if (value.tags !== undefined) {
        library.tags = libraryTagList(value.tags, library.sounds);
      }
      writeLibrarySync();
      event.returnValue = true;
    } catch (err) {
      log(`[flush] ${(err as Error).message}`);
      event.returnValue = false;
    }
  });

  // The folder shortcut, diagnostics and app links stay in the core with the
  // window handler; the plan keeps window and diagnostics in this module.
  ipcMain.handle('sounds:openFolder', async () => {
    ensureDirs();
    await shell.openPath(soundsDir());
  });

  ipcMain.handle('diag:copy', (_event, devices: unknown) => {
    clipboard.writeText(diagnosticsReport(devices));
    log('[diagnostics] report copied');
  });

  ipcMain.handle('diag:openLog', async () => {
    if (fs.existsSync(logPath())) {
      shell.showItemInFolder(logPath());
      return;
    }
    ensureDirs();
    await shell.openPath(app.getPath('userData'));
  });

  // The GPL lets users find the source from the program, so Settings has a link.
  ipcMain.handle('app:openSource', async () => {
    await shell.openExternal('https://github.com/Dolfijn004/Sidetone');
  });

  // The VB-CABLE licence asks the app to name the vendor's page. This app link
  // stays in the core with the other window and diagnostic handlers.
  ipcMain.handle('app:openCableSite', async () => {
    await shell.openExternal('https://vb-cable.com/');
  });
}
