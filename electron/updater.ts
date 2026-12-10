import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater, type Logger, type ProgressInfo, type UpdateInfo } from 'electron-updater';

export type UpdateState = {
  status:
    | 'unavailable'
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'up-to-date'
    | 'error';
  currentVersion: string;
  availableVersion?: string;
  progress: number;
  error?: string;
};

type UpdaterOptions = {
  log: (message: string) => void;
  beforeInstall: () => void;
};

/**
 * Only the Windows NSIS installer can replace itself in place. A Linux build
 * runs from source or from the distro, so the panel reports that instead.
 * The feed is the public release repository.
 */
export function createUpdater(options: UpdaterOptions) {
  const disabled =
    !app.isPackaged || process.env.SOUNDBOARD_DISABLE_UPDATES === '1' || process.platform !== 'win32';
  let checkInFlight = false;
  let downloadInFlight = false;

  let state: UpdateState = {
    status: disabled ? 'unavailable' : 'idle',
    currentVersion: app.getVersion(),
    progress: 0,
  };

  function broadcast(): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('updates:state', { ...state });
    }
  }

  function setState(patch: Partial<UpdateState>): void {
    state = { ...state, ...patch };
    broadcast();
  }

  function readableError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    return message.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Unknown update error.';
  }

  function fail(error: unknown): void {
    const message = readableError(error);
    options.log(`[updater] ${message}`);
    checkInFlight = false;
    downloadInFlight = false;
    setState({ status: 'error', error: message, progress: 0 });
  }

  const logger: Logger = {
    info: (message?: unknown) => options.log(`[updater] ${String(message ?? '')}`),
    warn: (message?: unknown) => options.log(`[updater:warn] ${String(message ?? '')}`),
    error: (message?: unknown) => options.log(`[updater:error] ${String(message ?? '')}`),
    debug: (message: string) => options.log(`[updater:debug] ${message}`),
  };

  autoUpdater.logger = logger;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  // This build uses the full NSIS installer, never a web installer.
  autoUpdater.disableWebInstaller = true;

  autoUpdater.on('checking-for-update', () => {
    checkInFlight = true;
    setState({ status: 'checking', error: undefined, progress: 0 });
  });

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    checkInFlight = false;
    setState({
      status: 'available',
      availableVersion: info.version,
      error: undefined,
      progress: 0,
    });
  });

  autoUpdater.on('update-not-available', () => {
    checkInFlight = false;
    setState({
      status: 'up-to-date',
      availableVersion: undefined,
      error: undefined,
      progress: 0,
    });
  });

  autoUpdater.on('download-progress', (info: ProgressInfo) => {
    setState({
      status: 'downloading',
      progress: Math.max(0, Math.min(100, Math.round(info.percent))),
      error: undefined,
    });
  });

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    downloadInFlight = false;
    options.log(`[updater] ${info.version} downloaded and ready to install`);
    setState({
      status: 'ready',
      availableVersion: info.version,
      error: undefined,
      progress: 100,
    });
  });

  autoUpdater.on('error', (error: Error) => {
    fail(error);
  });

  async function check(): Promise<void> {
    if (disabled || checkInFlight || downloadInFlight || state.status === 'ready') return;
    checkInFlight = true;
    setState({ status: 'checking', error: undefined, progress: 0 });
    try {
      options.log('[updater] checking for updates');
      const result = await autoUpdater.checkForUpdates();
      if (!result && state.status === 'checking') {
        checkInFlight = false;
        setState({ status: 'up-to-date', error: undefined, progress: 0 });
      }
    } catch (error) {
      fail(error);
    }
  }

  async function download(): Promise<void> {
    if (disabled || downloadInFlight || state.status !== 'available') return;
    downloadInFlight = true;
    setState({ status: 'downloading', error: undefined, progress: 0 });
    try {
      options.log('[updater] downloading update');
      await autoUpdater.downloadUpdate();
    } catch (error) {
      fail(error);
    } finally {
      downloadInFlight = false;
    }
  }

  function install(): void {
    if (state.status !== 'ready') return;
    options.log(`[updater] installing ${state.availableVersion ?? 'update'}`);
    options.beforeInstall();
    try {
      autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      fail(error);
    }
  }

  function start(): void {
    if (disabled) {
      options.log(
        process.platform === 'win32'
          ? '[updater] updates are disabled outside the installed app'
          : '[updater] in-app updates only replace the Windows installer; Linux builds update from source',
      );
      return;
    }
    options.log(`[updater] ${state.currentVersion} ready; checking in 6 seconds`);
    setTimeout(() => void check(), 6000);
  }

  function registerIpc(): void {
    ipcMain.handle('updates:getState', () => ({ ...state }));
    ipcMain.handle('updates:check', async () => {
      await check();
    });
    ipcMain.handle('updates:download', async () => {
      await download();
    });
    ipcMain.handle('updates:install', () => {
      install();
    });
  }

  return { registerIpc, start, getState: () => ({ ...state }) };
}
