/** Sync session state for preload and the Restart normally button. */
import { ipcMain } from 'electron';
import type { SessionMode } from '../src/shared/safe-mode.js';

export type SafeModeIpcDeps = {
  getSessionMode(): SessionMode;
  /** Returns false when the relaunch could not be started. */
  restartNormally(): boolean;
};

export function registerSafeModeIpc(deps: SafeModeIpcDeps): void {
  ipcMain.on('safe-mode:state', (event) => {
    event.returnValue = deps.getSessionMode();
  });
  ipcMain.handle('safe-mode:restart-normally', () => deps.restartNormally());
}
