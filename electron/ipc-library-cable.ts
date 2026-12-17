import { app, ipcMain } from 'electron';
import * as path from 'node:path';
import { installVbCable } from './vb-cable.js';
import { isWindows } from './linux.js';

export type CableIpcContext = {
  ensureLinuxSink(): Promise<string>;
  log(message: string): void;
};

export function registerCableIpc(ctx: CableIpcContext): void {
  // VB-CABLE is the one driver the app needs on Windows. Only the user starts it,
  // and the vendor's own signed setup does the install. See electron/vb-cable.ts.
  let cableInstallBusy = false;
  ipcMain.handle('cable:install', async (event) => {
    if (!isWindows) {
      return { ok: false, message: 'VB-CABLE is for Windows. On Linux Sidetone makes its own sink.' };
    }
    if (cableInstallBusy) return { ok: false, message: 'VB-CABLE is already being installed.' };
    cableInstallBusy = true;
    ctx.log('[cable] install requested');
    try {
      const result = await installVbCable(path.join(app.getPath('userData'), 'vb-cable'), (state) => {
        // The result line below carries the failure message, so log each message once.
        if (state.status !== 'error') ctx.log(`[cable] ${state.status}: ${state.message}`);
        if (!event.sender.isDestroyed()) event.sender.send('cable:state', state);
      });
      // Every run ends here, so the log always says how it ended, not just that it started.
      ctx.log(result.ok ? '[cable] setup finished' : `[cable] stopped: ${result.message}`);
      return result;
    } finally {
      cableInstallBusy = false;
    }
  });

  // On Linux the cable is a sink the app makes itself, so the same button retries
  // that instead of installing a driver.
  ipcMain.handle('cable:createSink', async () => {
    if (isWindows) return { ok: false, message: 'This button makes the Linux sink. Windows uses VB-CABLE.' };
    const error = await ctx.ensureLinuxSink();
    if (!error) return { ok: true, message: 'The Soundboard sink is ready.' };
    return { ok: false, message: `The Soundboard sink could not be created: ${error.slice(0, 200)}` };
  });
}
