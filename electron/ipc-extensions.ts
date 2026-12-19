import { ipcMain } from 'electron';
import type { ExtensionsManager } from './extensions.js';

/** Small IPC layer for the step-3 extensions page. No renderer page is built yet. */
export function registerExtensionsIpc(manager: ExtensionsManager): void {
  ipcMain.handle('extensions:listAvailable', () => manager.listAvailable());
  ipcMain.handle('extensions:listInstalled', () => manager.listInstalled());
  ipcMain.handle('extensions:install', (_event, id: unknown) =>
    manager.install(typeof id === 'string' ? id : ''),
  );
  ipcMain.handle('extensions:enable', (_event, id: unknown) => manager.enable(typeof id === 'string' ? id : ''));
  ipcMain.handle('extensions:disable', (_event, id: unknown) =>
    manager.disable(typeof id === 'string' ? id : ''),
  );
}
