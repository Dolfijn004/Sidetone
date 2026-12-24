/**
 * Small theme IPC surface: list the available themes, read the active theme
 * payload and set the active theme. The blocking boot path uses the same
 * resolver through the synchronous `theme:initial` channel.
 */
import { ipcMain } from 'electron';
import type { Library } from '../src/shared/helpers.js';
import { themePayloadFor, type ThemePayload, type ThemeSummary } from '../src/shared/themes.js';
import {
  activeThemeInfo,
  activeThemePayload,
  listThemeSummaries,
} from './theme-selection.js';
import type { ThemeService } from './theme-service.js';

export type ThemeIpcDeps = {
  service: ThemeService | null;
  getLibrary(): Library;
  persist(register?: boolean): Promise<string[]>;
  setWindowTheme(themeId: string): void;
  log(message: string): void;
};

export function registerThemeIpc(deps: ThemeIpcDeps): void {
  const currentPayload = (): ThemePayload =>
    activeThemePayload(deps.service, deps.getLibrary().settings.themeId, deps.log);

  ipcMain.handle('themes:list', (): ThemeSummary[] => listThemeSummaries(deps.service));
  ipcMain.handle('themes:getActive', (): ThemePayload => currentPayload());
  // Preload asks synchronously before the page first draws, so a custom theme
  // (or Light) applies through the same token layer without a dark flash.
  ipcMain.on('theme:initial', (event) => {
    event.returnValue = currentPayload();
  });

  ipcMain.handle('themes:setActive', async (_event, requested: unknown): Promise<ThemePayload> => {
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
  });
}
