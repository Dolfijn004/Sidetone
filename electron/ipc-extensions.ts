import { ipcMain } from 'electron';
import type { ExtensionsManager } from './extensions.js';

/** IPC layer for the Extensions page. All validation stays in the manager. */
export function registerExtensionsIpc(manager: ExtensionsManager): void {
  ipcMain.handle('extensions:listAvailable', () => manager.listAvailable());
  ipcMain.handle('extensions:listInstalled', async () => {
    // Startup activation may still be running a slow onEnable; wait so the
    // page reads the final error or ready state instead of a stale record.
    await manager.ready();
    return manager.listInstalled();
  });
  ipcMain.handle('extensions:details', (_event, id: unknown) =>
    manager.getDetails(typeof id === 'string' ? id : ''),
  );
  ipcMain.handle('extensions:install', (_event, id: unknown) =>
    manager.install(typeof id === 'string' ? id : ''),
  );
  ipcMain.handle('extensions:enable', (_event, id: unknown) => manager.enable(typeof id === 'string' ? id : ''));
  ipcMain.handle('extensions:disable', (_event, id: unknown) =>
    manager.disable(typeof id === 'string' ? id : ''),
  );
  ipcMain.handle('extensions:saveSettings', (_event, id: unknown, settings: unknown) =>
    manager.saveSettings(typeof id === 'string' ? id : '', settings),
  );
  ipcMain.handle('extensions:remove', (_event, id: unknown) =>
    manager.removeExtension(typeof id === 'string' ? id : ''),
  );
  ipcMain.handle('extensions:saveChoice', (_event, id: unknown, soundId: unknown, choice: unknown) =>
    manager.saveChoice(typeof id === 'string' ? id : '', soundId, choice),
  );
  ipcMain.handle('extensions:signal', (_event, signal: unknown) => manager.emitSignal(signal));
  ipcMain.handle('extensions:testSignal', (_event, id: unknown) =>
    manager.testSignal(typeof id === 'string' ? id : ''),
  );
}
