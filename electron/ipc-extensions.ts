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

/** Register one handler; the sender check runs once and synchronously before it. */
function handleTrusted<TArgs extends unknown[]>(
  channel: string,
  handler: (...args: TArgs) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    assertTrustedSender(event);
    return handler(...(args as TArgs));
  });
}

/** IPC layer for the Extensions page. All validation stays in the manager. */
export function registerExtensionsIpc(manager: ExtensionsManager): void {
  handleTrusted('extensions:listAvailable', () => manager.listAvailable());
  handleTrusted('extensions:listInstalled', async () => {
    // Startup activation may still be running a slow onEnable; wait so the
    // page reads the final error or ready state instead of a stale record.
    await manager.ready();
    return manager.listInstalled();
  });
  handleTrusted('extensions:storeWarning', async () => {
    await manager.ready();
    return manager.storeWarning();
  });
  handleTrusted('extensions:details', (id: unknown) =>
    manager.getDetails(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:icon', (id: unknown) =>
    manager.getIcon(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:install', (id: unknown) =>
    manager.install(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:enable', (id: unknown) =>
    manager.enable(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:disable', (id: unknown) =>
    manager.disable(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:saveSettings', (id: unknown, settings: unknown) =>
    manager.saveSettings(typeof id === 'string' ? id : '', settings),
  );
  handleTrusted('extensions:remove', (id: unknown) =>
    manager.removeExtension(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:saveChoice', (id: unknown, soundId: unknown, choice: unknown) =>
    manager.saveChoice(typeof id === 'string' ? id : '', soundId, choice),
  );
  handleTrusted('extensions:saveSecret', (id: unknown, name: unknown, value: unknown) =>
    manager.saveSecret(typeof id === 'string' ? id : '', name, value),
  );
  handleTrusted('extensions:clearSecret', (id: unknown, name: unknown) =>
    manager.clearSecret(typeof id === 'string' ? id : '', name),
  );
  handleTrusted('extensions:clearData', (id: unknown) =>
    manager.clearData(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:getLog', (id: unknown) =>
    manager.getLog(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:clearLog', (id: unknown) =>
    manager.clearLog(typeof id === 'string' ? id : ''),
  );
  handleTrusted('extensions:signal', (signal: unknown) => manager.emitSignal(signal));
  handleTrusted('extensions:testSignal', (id: unknown, soundId: unknown) =>
    manager.testSignal(
      typeof id === 'string' ? id : '',
      typeof soundId === 'string' ? soundId : undefined,
    ),
  );
  handleTrusted('extensions:panelMessage', (id: unknown, message: unknown) =>
    manager.sendPanelMessage(typeof id === 'string' ? id : '', message),
  );
  handleTrusted('extensions:panelOpen', (id: unknown, open: unknown) =>
    manager.setPanelOpen(typeof id === 'string' ? id : '', open === true),
  );
}
