import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { ExtensionsManager } from './extensions.js';

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const frame = event?.senderFrame;
  if (!frame || frame.parent) {
    throw new Error('Extension access is not allowed from this frame.');
  }
  let url: URL;
  try {
    url = new URL(frame.url);
  } catch {
    throw new Error('Extension access is not allowed from this page.');
  }
  if (url.protocol !== 'app:' || url.host !== 'soundboard') {
    throw new Error('Extension access is not allowed from this page.');
  }
}

/** IPC layer for the Extensions page. All validation stays in the manager. */
export function registerExtensionsIpc(manager: ExtensionsManager): void {
  ipcMain.handle('extensions:listAvailable', (event) => {
    assertTrustedSender(event);
    return manager.listAvailable();
  });
  ipcMain.handle('extensions:listInstalled', async (event) => {
    assertTrustedSender(event);
    // Startup activation may still be running a slow onEnable; wait so the
    // page reads the final error or ready state instead of a stale record.
    await manager.ready();
    return manager.listInstalled();
  });
  ipcMain.handle('extensions:storeWarning', async (event) => {
    assertTrustedSender(event);
    await manager.ready();
    return manager.storeWarning();
  });
  ipcMain.handle('extensions:details', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.getDetails(typeof id === 'string' ? id : '');
  });
  ipcMain.handle('extensions:install', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.install(typeof id === 'string' ? id : '');
  });
  ipcMain.handle('extensions:enable', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.enable(typeof id === 'string' ? id : '');
  });
  ipcMain.handle('extensions:disable', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.disable(typeof id === 'string' ? id : '');
  });
  ipcMain.handle('extensions:saveSettings', (event, id: unknown, settings: unknown) => {
    assertTrustedSender(event);
    return manager.saveSettings(typeof id === 'string' ? id : '', settings);
  });
  ipcMain.handle('extensions:remove', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.removeExtension(typeof id === 'string' ? id : '');
  });
  ipcMain.handle('extensions:saveChoice', (event, id: unknown, soundId: unknown, choice: unknown) => {
    assertTrustedSender(event);
    return manager.saveChoice(typeof id === 'string' ? id : '', soundId, choice);
  });
  ipcMain.handle('extensions:signal', (event, signal: unknown) => {
    assertTrustedSender(event);
    return manager.emitSignal(signal);
  });
  ipcMain.handle('extensions:testSignal', (event, id: unknown) => {
    assertTrustedSender(event);
    return manager.testSignal(typeof id === 'string' ? id : '');
  });
}
