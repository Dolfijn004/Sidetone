import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron';
import { autoUpdater, type Logger, type ProgressInfo, type UpdateInfo } from 'electron-updater';
import * as fs from 'node:fs';
import { installKind, isNewerVersion, packageUpdateCommand, releaseAssetFor } from './linux.js';

export type UpdateMode = 'installer' | 'appimage' | 'package' | 'none';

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
  /** Which update path this copy uses. */
  mode: UpdateMode;
  /** The command that installs the new version with the package manager. */
  command?: string;
  /** The release file that belongs to this copy. */
  asset?: string;
  /** The release page, for the button in package mode. */
  releasePage?: string;
};

type UpdaterOptions = {
  log: (message: string) => void;
  beforeInstall: () => void | Promise<void>;
  /** Called when the installer could not start, so the app keeps acting normally. */
  installFailed?: () => void;
};

/** The marker file the deb, rpm and pacman install scripts write. */
const INSTALL_MARKER = '/usr/share/sidetone/installed-by';
const RELEASE_API = 'https://api.github.com/repos/Dolfijn004/Sidetone/releases';

function readInstallMarker(): string {
  try {
    return fs.readFileSync(INSTALL_MARKER, 'utf8');
  } catch {
    return '';
  }
}

/** Which distro family this is, so an rpm install gets the right package manager command. */
function readOsRelease(): string {
  try {
    return fs.readFileSync('/etc/os-release', 'utf8');
  } catch {
    return '';
  }
}

/**
 * Which update path this copy can use.
 *
 * - Windows: the NSIS installer replaces itself (unchanged).
 * - AppImage: electron-updater downloads the new file and swaps it in at quit.
 * - deb, rpm, pacman: the package manager owns the files, so the panel names the
 *   new package and the command instead of writing into /opt.
 * - A source run has nothing to update.
 */
function updateMode(): UpdateMode {
  if (!app.isPackaged) return 'none';
  if (process.platform === 'win32') return 'installer';
  const kind = installKind(process.env, readInstallMarker());
  if (kind === 'appimage') return 'appimage';
  if (kind === 'source') return 'none';
  return 'package';
}

export function createUpdater(options: UpdaterOptions) {
  const mode = updateMode();
  const disabled = mode === 'none' || process.env.SOUNDBOARD_DISABLE_UPDATES === '1';
  let checkInFlight = false;
  let downloadInFlight = false;
  let installInFlight = false;

  let state: UpdateState = {
    status: disabled ? 'unavailable' : 'idle',
    currentVersion: app.getVersion(),
    progress: 0,
    mode,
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

  if (mode === 'installer' || mode === 'appimage') {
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

    // A test or a local mirror can point the AppImage at another feed. The
    // release files and latest-linux.yml have to be in that folder.
    const feed = (process.env.SIDETONE_UPDATE_URL ?? '').trim();
    if (mode === 'appimage' && feed) {
      autoUpdater.setFeedURL({ provider: 'generic', url: feed });
      options.log(`[updater] feed ${feed}`);
    }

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
  }

  /**
   * The package copies cannot replace their own files: /opt belongs to the
   * package manager. So the check asks the release feed what is out, names the
   * file for this distro, and gives the command that installs it.
   */
  async function checkPackage(): Promise<void> {
    checkInFlight = true;
    setState({ status: 'checking', error: undefined, progress: 0 });
    try {
      const feed = (process.env.SIDETONE_UPDATE_FEED ?? '').trim() || `${RELEASE_API}/latest`;
      options.log(`[updater] checking ${feed}`);
      const response = await fetch(feed, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': `Sidetone/${app.getVersion()}` },
      });
      if (!response.ok) throw new Error(`The release feed answered ${response.status}.`);
      const release = (await response.json()) as {
        tag_name?: unknown;
        html_url?: unknown;
        assets?: { name?: unknown }[];
      };
      const tag = String(release.tag_name ?? '').replace(/^v/, '');
      if (!tag) throw new Error('The release feed has no version.');
      const files = (release.assets ?? [])
        .map((asset) => String(asset.name ?? ''))
        .filter((name) => /\.(deb|rpm|AppImage)$/.test(name) || name.endsWith('.pkg.tar.zst'));
      const kind = installKind(process.env, readInstallMarker());
      checkInFlight = false;
      if (!isNewerVersion(app.getVersion(), tag)) {
        setState({ status: 'up-to-date', availableVersion: undefined, error: undefined, progress: 0 });
        return;
      }
      setState({
        status: 'available',
        availableVersion: tag,
        progress: 0,
        error: undefined,
        command: packageUpdateCommand(kind, readOsRelease()),
        asset: releaseAssetFor(kind, files),
        releasePage: String(release.html_url ?? ''),
      });
    } catch (error) {
      fail(error);
    }
  }

  async function check(): Promise<void> {
    if (disabled || checkInFlight || downloadInFlight || state.status === 'ready') return;
    if (mode === 'package') {
      await checkPackage();
      return;
    }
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
    // A package install is a single file the package manager fetches itself.
    if (mode === 'package') return;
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

  async function install(): Promise<void> {
    if (state.status !== 'ready') {
      // Package mode: show the release and put the command on the clipboard,
      // because the package manager has to do the install.
      if (mode === 'package' && state.command) {
        clipboard.writeText(state.command);
        options.log(`[updater] package update: ${state.command}`);
        if (state.releasePage) void shell.openExternal(state.releasePage);
      }
      return;
    }
    // A second click while extensions are shutting down must not call quitAndInstall twice.
    if (installInFlight) return;
    installInFlight = true;
    options.log(`[updater] installing ${state.availableVersion ?? 'update'}`);
    try {
      // Stop extensions and await their bounded shutdown before the updater quits.
      await options.beforeInstall();
      autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      options.installFailed?.();
      fail(error);
    } finally {
      // If quitAndInstall returns without quitting, the user can try the install again.
      installInFlight = false;
    }
  }

  function start(): void {
    if (disabled) {
      options.log(
        mode === 'none'
          ? process.platform === 'win32'
            ? '[updater] updates are disabled outside the installed app'
            : '[updater] in-app updates need the AppImage or a package; this is a source run'
          : '[updater] updates are turned off for this run',
      );
      return;
    }
    const how =
      mode === 'appimage'
        ? 'the AppImage updates itself'
        : mode === 'package'
          ? 'the package manager installs updates'
          : 'the installer updates itself';
    options.log(`[updater] ${state.currentVersion} ready (${how}); checking in 6 seconds`);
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
    ipcMain.handle('updates:install', async () => {
      await install();
    });
  }

  return { registerIpc, start, getState: () => ({ ...state }) };
}
