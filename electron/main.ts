import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  safeStorage,
  session,
  Tray,
} from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import * as path from 'node:path';
import { isWindows, setLinuxAutostart } from './linux.js';
import { createUpdater, type UpdateState } from './updater.js';
import { createWhatsNew, hasExistingAppData } from './whats-new.js';
import { moveDataFolder, renameLogFiles, type MoveResult } from './data-move.js';
import { createDeck } from './deck.js';
import {
  AUDIO_EXT,
  autoBackupsDir,
  backupPath,
  buildSound,
  coversDir,
  ensureDirs,
  getDeck,
  getLastHotkeyFailures,
  getLibrary,
  getWin,
  libraryPath,
  loadLibrary,
  log,
  logPath,
  missingSoundIds,
  prettyName,
  setDeck,
  setLastHotkeyFailures,
  setWin,
  soundsDir,
  writeLibrarySync,
  writing,
} from './ipc-library-store.js';
import { purgeTrash } from './ipc-library-delete.js';
import { createAutoBackupRunner, type AutoBackupRunner } from './auto-backup.js';
import { registerLibraryIpc } from './ipc-library.js';
import { registerTtsIpc, ttsDir } from './ipc-tts.js';
import { registerLinkIpc } from './ipc-link.js';
import { registerRecordIpc } from './ipc-record.js';
import { createExtensionsManager, type ExtensionsManager } from './extensions.js';
import { createSafeStorageCipher } from './extensions-secrets.js';
import {
  createLocalExtensionFetch,
  isExtensionTestMode,
  localExtensionFixturesDir,
} from './extensions-dev.js';
import { registerExtensionsIpc } from './ipc-extensions.js';
import { extensionPanelResponse, isAllowedPanelFrameNavigation } from './extensions-panel.js';
import { isAllowedAppPermission } from './permissions.js';
import { EXTENSION_PANEL_SCHEME } from '../src/shared/extensions.js';
import type { Sound } from '../src/shared/helpers.js';
import { DEFAULT_THEME_ID, resetThemeSetting } from '../src/shared/themes.js';
import { isUserThemeId } from '../src/shared/theme-format.js';
import { createThemeService, createActionQueue, type ThemeService } from './theme-service.js';
import { createThemeCssStore, type ThemeCssStore } from './theme-css.js';
import { activeThemeBackground } from './theme-selection.js';
import { registerThemeIpc } from './ipc-themes.js';
import { registerSafeModeIpc } from './ipc-safe-mode.js';
import { windowChromeFor } from './window-bar.js';
import {
  createStartupEscapeWatcher,
  loadStartupWindow,
  relaunchArgs,
  STARTUP_GATE_HTML,
  waitForWindowLoad,
} from './safe-mode.js';
import {
  RESET_THEME_FLAG,
  sessionModeFromArgv,
  type SessionMode,
} from '../src/shared/safe-mode.js';

// Keep in sync with build.appId in package.json. Windows uses it for the
// taskbar identity, the shortcut and the "Start with Windows" registry value.
const APP_ID = 'com.dolfijn.soundboard';

// A smoke test or portable run can point the app at a throwaway data folder.
// The startup entry is left untouched in that mode so a test can never change
// the real "Start with Windows" setting.
const profileOverride = (process.env.SIDETONE_USER_DATA ?? process.env.SOUNDBOARD_USER_DATA)?.trim();
const isolatedProfile = Boolean(profileOverride);
if (profileOverride) {
  const dir = path.resolve(profileOverride);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

// The app is Sidetone from 1.0.4. From 1.0.5 the data folder uses the new name
// too: move the old folder once, so the library, log and backups follow.
let dataMove: MoveResult = 'none';
if (!profileOverride) {
  const appData = app.getPath('appData');
  const oldDir = path.join(appData, 'Soundboard');
  const newDir = path.join(appData, 'Sidetone');
  dataMove = moveDataFolder(oldDir, newDir);
  if (dataMove === 'failed') {
    // Keep the old folder in use, so no sound is lost.
    app.setPath('userData', oldDir);
  } else {
    if (dataMove !== 'none') renameLogFiles(newDir);
    app.setPath('userData', newDir);
  }
}



const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const AUDIO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
};

/** Serve one library sound to a streaming audio element, with Range support for seeking. */
async function audioStreamResponse(file: string, request: Request): Promise<Response> {
  const name = path.basename(file);
  const ext = path.extname(name).toLowerCase();
  if (!name || name !== file || !AUDIO_EXT.has(ext) || !AUDIO_MIME[ext]) {
    return new Response('Not found', { status: 404 });
  }
  const target = path.join(soundsDir(), name);
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(target);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  if (!stat.isFile()) return new Response('Not found', { status: 404 });
  const size = stat.size;
  const headers: Record<string, string> = {
    'content-type': AUDIO_MIME[ext],
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  };
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = (request.headers.get('range') ?? '').trim();
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (match && (match[1] !== '' || match[2] !== '')) {
    if (match[1] === '') {
      const suffix = Math.min(size, Math.max(0, Number(match[2])));
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === '' ? size - 1 : Math.min(size - 1, Number(match[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response('Range not satisfiable', {
        status: 416,
        headers: { ...headers, 'content-range': `bytes */${size}` },
      });
    }
    status = 206;
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = String(end - start + 1);
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
  const body = Readable.toWeb(fs.createReadStream(target, { start, end })) as unknown as BodyInit;
  return new Response(body, { status, headers });
}

const rendererRoot = () => path.join(app.getAppPath(), 'dist', 'renderer');

const LOG_TAIL_BYTES = 24 * 1024;
const LOG_TAIL_LINES = 120;

let tray: Tray | null = null;
let quitting = false;
let autoBackups: AutoBackupRunner | null = null;
let extensions: ExtensionsManager | null = null;
let extensionManager: ExtensionsManager | null = null;
let extensionsShutdownDone = false;
let extensionsShutdownPromise: Promise<void> | null = null;
let installingUpdate = false;
let themeService: ThemeService | null = null;
let themeCssStore: ThemeCssStore | null = null;
let themeShutdownDone = false;
let themeShutdownPromise: Promise<void> | null = null;

const startupArgMode = sessionModeFromArgv(process.argv);
let safeMode = startupArgMode.safeMode;
let themeCssDisabled = startupArgMode.themeCssDisabled;
let startupGate: BrowserWindow | null = null;
let startupInputWatcher: ReturnType<typeof createStartupEscapeWatcher> | null = null;
let startupAcceptingInput = false;

function currentSessionMode(): SessionMode {
  return { safeMode, themeCssDisabled: safeMode || themeCssDisabled };
}

function enterSafeMode(reason: string): void {
  if (safeMode) return;
  safeMode = true;
  themeCssDisabled = true;
  log(`[safe-mode] ${reason}`);
}

function handleStartupInput(input: unknown): void {
  if (!startupAcceptingInput || !startupInputWatcher) return;
  if (startupInputWatcher.handleInput(input)) enterSafeMode('Escape held during startup');
}

function restartApp(inSafeMode: boolean): boolean {
  if (quitting) return false;
  log(`[safe-mode] restarting ${inSafeMode ? 'in safe mode' : 'normally'}`);
  // Entering safe mode must not write the profile while the normal session
  // closes (the renderer's beforeunload flush is skipped by the session guard).
  const previousSafeMode = safeMode;
  const previousCssDisabled = themeCssDisabled;
  if (inSafeMode) {
    safeMode = true;
    themeCssDisabled = true;
    autoBackups?.stop();
  }
  quitting = true;
  try {
    app.relaunch({ args: relaunchArgs(process.argv, inSafeMode) });
  } catch (err) {
    quitting = false;
    safeMode = previousSafeMode;
    themeCssDisabled = previousCssDisabled;
    log(`[safe-mode] could not relaunch: ${(err as Error).message}`);
    return false;
  }
  app.quit();
  return true;
}

function stopExtensions(): Promise<void> {
  if (extensionsShutdownDone) return Promise.resolve();
  if (extensionsShutdownPromise) return extensionsShutdownPromise;
  const current = extensions;
  if (!current) {
    extensionsShutdownDone = true;
    return Promise.resolve();
  }
  extensions = null;
  extensionsShutdownPromise = current
    .shutdown()
    .catch((err) => log(`[extensions] could not stop extensions: ${(err as Error).message}`))
    .finally(() => {
      extensionsShutdownDone = true;
    });
  return extensionsShutdownPromise;
}

/**
 * Wait for queued theme saves, imports and deletes before the app exits. Keep
 * the service reference until `will-quit`: the window's beforeunload flushSync
 * still validates the selected theme id after this stop, and a stopped service
 * keeps its loaded records for that lookup.
 */
function stopThemeService(): Promise<void> {
  if (themeShutdownDone) return Promise.resolve();
  if (themeShutdownPromise) return themeShutdownPromise;
  const current = themeService;
  themeShutdownPromise = (current?.stop() ?? Promise.resolve())
    .catch((err) => log(`[theme] could not stop the theme service: ${(err as Error).message}`))
    .finally(() => {
      themeShutdownDone = true;
    });
  return themeShutdownPromise;
}

/** Main passes this to library/profile normalisation, so custom ids stay valid. */
function themeIsAvailable(themeId: string): boolean {
  if (safeMode && isUserThemeId(themeId)) return true;
  return Boolean(themeService?.getTheme(themeId));
}

/** Window background for a theme id, including a custom theme's `--bg`. */
function themeBackgroundFor(themeId: string): string {
  if (safeMode) return activeThemeBackground(null, DEFAULT_THEME_ID);
  return activeThemeBackground(themeService, themeId, log, { disableThemeCss: themeCssDisabled });
}

function restartExtensionsAfterFailedUpdate(): void {
  const manager = extensionManager;
  if (!manager) return;
  extensions = manager;
  extensionsShutdownDone = false;
  extensionsShutdownPromise = null;
  void manager.restart().catch((err) => log(`[extensions] could not restart: ${(err as Error).message}`));
}

/** Start the theme service again after a failed update so theme writes keep working. */
function restartThemeServiceAfterFailedUpdate(): void {
  const current = themeService;
  if (!current) return;
  themeShutdownDone = false;
  themeShutdownPromise = null;
  void current.start().catch((err) => log(`[theme] could not restart the theme service: ${(err as Error).message}`));
}

function showWindow(): void {
  const win = getWin();
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Keep the OS startup entry in step with the opt-in setting. */
function applyLoginItem(): void {
  if (isolatedProfile) return;
  if (!isWindows) {
    // Electron has no Linux login item, so the app writes the XDG autostart entry.
    // The AppImage runs from a temporary mount, so point at the AppImage file.
    const exec = process.env.APPIMAGE || process.execPath;
    const args = process.env.APPIMAGE || app.isPackaged ? [] : [app.getAppPath()];
    void setLinuxAutostart(getLibrary().settings.openAtLogin, exec, args).catch((err) => {
      log(`[login] could not update the startup entry: ${(err as Error).message}`);
    });
    return;
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: getLibrary().settings.openAtLogin,
      path: process.execPath,
      args: app.isPackaged ? [] : [app.getAppPath()],
      // Pin the registry value name instead of relying on the AUMID default,
      // so the uninstaller knows exactly which Run value to delete.
      name: APP_ID,
    });
  } catch (err) {
    log(`[login] could not update the startup entry: ${(err as Error).message}`);
  }
}

// Tray and --reset-theme both return to Default without using the Themes panel.
// Startup writes synchronously before writers exist; runtime resets use the
// serialized persist path so they cannot race an in-flight save.
function resetAppearance(source: string, save: 'sync' | 'async'): void {
  if (safeMode) {
    log(`[theme] ${source}: appearance reset skipped in safe mode`);
    return;
  }
  const settings = getLibrary().settings;
  if (!resetThemeSetting(settings)) {
    log(`[theme] ${source}: appearance is already Default (dark)`);
    return;
  }
  log(`[theme] ${source}: appearance reset to Default (dark)`);
  const failed = (err: unknown): void =>
    log(`[theme] ${source}: appearance reset in memory, but saving failed: ${(err as Error).message}`);
  if (save === 'sync') {
    try {
      writeLibrarySync();
    } catch (err) {
      failed(err);
    }
  } else {
    void persist(false).catch(failed);
  }
  updateTrayMenu();
  const win = getWin();
  if (win && typeof win.setBackgroundColor === 'function') {
    win.setBackgroundColor(themeBackgroundFor(settings.themeId));
  }
  win?.webContents?.send('settings:changed', settings);
}

function updateTrayMenu(): void {
  if (!tray) return;
  const show = getLibrary().settings.showHotkey
    ? `Show Sidetone (${getLibrary().settings.showHotkey})`
    : 'Show Sidetone';
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: show, click: () => showWindow() },
      { label: 'Stop all sounds', click: () => getWin()?.webContents.send('sound:stop') },
      { label: 'Start/stop recording', click: () => getWin()?.webContents.send('record:toggle') },
      { type: 'separator' },
      {
        label: isWindows ? 'Start with Windows' : 'Start at login',
        type: 'checkbox',
        enabled: !safeMode,
        checked: getLibrary().settings.openAtLogin,
        click: (item) => {
          if (safeMode) return;
          getLibrary().settings.openAtLogin = item.checked;
          applyLoginItem();
          void persist(false);
          updateTrayMenu();
          getWin()?.webContents.send('settings:changed', getLibrary().settings);
        },
      },
      { label: 'Reset appearance', enabled: !safeMode, click: () => resetAppearance('tray menu', 'async') },
      {
        label: getWin() && !getWin()?.isDestroyed() ? 'Restart in safe mode' : 'Start in safe mode',
        click: () => restartApp(true),
      },
      { type: 'separator' },
      {
        label: 'Quit Sidetone',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.setToolTip('Sidetone');
}

/**
 * On Linux the virtual cable is a PulseAudio/PipeWire sink. Create the same
 * `Soundboard` sink that VB-CABLE provides on Windows, so "Use cable" works on
 * a fresh machine. Best effort: without pactl the app still runs.
 */
async function ensureLinuxSink(): Promise<string> {
  if (isWindows) return '';
  const run = (args: string[]): Promise<string> =>
    new Promise((resolve, reject) => {
      const child = execFile('pactl', args, { timeout: 10000 }, (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr).trim() || error.message));
        else resolve(String(stdout ?? ''));
      });
      trackChild(child);
    });
  try {
    const sinks = await run(['list', 'short', 'sinks']);
    if (/^\d+\tSoundboard\t/m.test(sinks)) {
      log('[audio] virtual sink Soundboard is present');
      return '';
    }
    await run([
      'load-module',
      'module-null-sink',
      'sink_name=Soundboard',
      'sink_properties=device.description=Soundboard',
    ]);
    log('[audio] created the virtual sink Soundboard');
    return '';
  } catch (err) {
    const message = (err as Error).message;
    log(`[audio] could not create the virtual sink Soundboard: ${message}`);
    return message;
  }
}

/**
 * An AppImage mounts itself with FUSE. When the libraries are missing the runtime stops
 * before the app starts, so the window can say which package to install as soon as the
 * app does run (through the extract-and-run fallback).
 */
let fuseReport: { present: boolean; hint: string } | null = null;

async function linuxFuseReport(): Promise<{ present: boolean; hint: string }> {
  if (isWindows) return { present: true, hint: '' };
  // Only an AppImage mounts a file system. A package or a source run never needs
  // FUSE, so the banner would be wrong advice there.
  if (!process.env.APPIMAGE) return { present: true, hint: '' };
  if (fuseReport) return fuseReport;
  const device = await fsp.access('/dev/fuse').then(() => true).catch(() => false);
  const library = await new Promise<boolean>((resolve) => {
    const child = execFile('ldconfig', ['-p'], { timeout: 10000 }, (error, stdout) => {
      resolve(!error && /libfuse\.so\.2/.test(String(stdout)));
    });
    trackChild(child);
  });
  // The AppImage runtime also needs the setuid helper, which ships in the `fuse` package.
  const helper = await new Promise<boolean>((resolve) => {
    const child = execFile('fusermount', ['-V'], { timeout: 10000 }, (error) => resolve(!error));
    trackChild(child);
  });
  const present = device && library && helper;
  fuseReport = {
    present,
    hint: present
      ? ''
      : 'FUSE is missing, so the AppImage cannot mount itself. Install it: Ubuntu 24.04 → ' +
        'sudo apt install libfuse2t64 fuse, Debian 12 → sudo apt install fuse, Arch → sudo pacman -S fuse2. ' +
        `Until then start it with APPIMAGE_EXTRACT_AND_RUN=1 ./Sidetone-${app.getVersion()}.AppImage.`,
  };
  if (!present) log('[fuse] libfuse.so.2 or /dev/fuse is missing');
  return fuseReport;
}

function createTray(): void {
  if (tray) return;
  try {
    const image = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'tray.png'));
    if (image.isEmpty()) {
      log('[tray] icon missing at assets/tray.png');
      return;
    }
    tray = new Tray(image.resize({ width: 16, height: 16 }));
    tray.on('click', () => {
      const win = getWin();
      if (win?.isVisible()) win.hide();
      else showWindow();
    });
    updateTrayMenu();
    log('[tray] ready');
  } catch (err) {
    log(`[tray] could not start: ${(err as Error).message}`);
  }
}

/** Small startup gate that listens for held Escape before the main window is ready. */
function createStartupGate(): void {
  try {
    const gate = new BrowserWindow({
      width: 380,
      height: 128,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#0b0d12',
      title: 'Sidetone',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    startupGate = gate;
    gate.webContents.on('before-input-event', (_event, input) => handleStartupInput(input));
    gate.once('ready-to-show', () => {
      if (gate.isDestroyed()) return;
      gate.show();
      gate.focus();
    });
    gate.on('closed', () => {
      if (startupGate === gate) startupGate = null;
    });
    void gate.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(STARTUP_GATE_HTML)}`);
  } catch (err) {
    startupGate = null;
    log(`[safe-mode] could not create the startup gate: ${(err as Error).message}`);
  }
}

const queued = new Set<string>();
const liveChildren = new Set<ChildProcess>();

function trackChild<T extends ChildProcess>(child: T): T {
  liveChildren.add(child);
  child.once('close', () => liveChildren.delete(child));
  return child;
}

function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid && isWindows) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
      return;
    } catch {
      /* fall through to kill() */
    }
  }
  if (pid && !isWindows) {
    // yt-dlp runs in its own process group, so ffmpeg dies with it.
    try {
      process.kill(-pid, 'SIGKILL');
      return;
    } catch {
      /* the group is already gone */
    }
  }
  try {
    child.kill();
  } catch {
    /* already gone */
  }
}

function killChildren(): void {
  for (const child of [...liveChildren]) killTree(child);
  liveChildren.clear();
}


const registeredHotkeys = new Map<string, { accel: string; target: string }>();

/** Registers only shortcuts that are new or changed, so existing hotkeys never go dead. */
function reconcileHotkeys(): string[] {
  const desired = new Map<string, { accel: string; target: string; action: () => void; label: string }>();
  const failures: string[] = [];
  const want = (accel: string, target: string, action: () => void, label: string): void => {
    const trimmed = accel.trim();
    const key = trimmed.toLowerCase();
    if (!key) return;
    if (desired.has(key)) {
      failures.push(label);
      return;
    }
    desired.set(key, { accel: trimmed, target, action, label });
  };

  const library = getLibrary();
  if (library.settings.panicHotkey) {
    want(
      library.settings.panicHotkey,
      'panic',
      () => getWin()?.webContents.send('sound:stop'),
      `Stop everything (${library.settings.panicHotkey})`,
    );
  }
  if (library.settings.showHotkey) {
    want(
      library.settings.showHotkey,
      'show',
      () => showWindow(),
      `Show Sidetone (${library.settings.showHotkey})`,
    );
  }
  if (library.settings.recordHotkey) {
    want(
      library.settings.recordHotkey,
      'record',
      () => getWin()?.webContents.send('record:toggle'),
      `Record (${library.settings.recordHotkey})`,
    );
  }
  for (const sound of library.sounds) {
    if (!sound.hotkey) continue;
    want(sound.hotkey, sound.id, () => getWin()?.webContents.send('sound:trigger', sound.id), `${sound.name} (${sound.hotkey})`);
  }

  for (const [key, entry] of [...registeredHotkeys]) {
    const next = desired.get(key);
    if (next && next.target === entry.target && next.accel === entry.accel) continue;
    try {
      globalShortcut.unregister(entry.accel);
    } catch {
      /* ignore */
    }
    registeredHotkeys.delete(key);
  }

  for (const [key, entry] of desired) {
    if (registeredHotkeys.has(key)) continue;
    let ok = false;
    try {
      ok = globalShortcut.register(entry.accel, entry.action);
    } catch {
      ok = false;
    }
    if (ok) registeredHotkeys.set(key, { accel: entry.accel, target: entry.target });
    else failures.push(entry.label);
  }
  return failures;
}


let writeChain: Promise<void> = Promise.resolve();

/** Atomic write + rolling .bak, serialized so two saves can never interleave. */
function persist(register = false): Promise<string[]> {
  if (safeMode) return Promise.resolve(getLastHotkeyFailures());
  const task = writeChain.then(async () => {
    ensureDirs();
    const file = libraryPath();
    const temp = `${file}.tmp`;
    await fsp.writeFile(temp, JSON.stringify(getLibrary(), null, 2), 'utf8');
    try {
      await fsp.copyFile(file, backupPath());
    } catch {
      /* first save: no previous file to back up */
    }
    await fsp.rename(temp, file);
    if (register) setLastHotkeyFailures(reconcileHotkeys());
    return getLastHotkeyFailures();
  });
  writeChain = task.then(
    () => {},
    () => {},
  );
  return task;
}


/** Pick up audio files that were dropped into the sounds folder while the app was closed. */
async function scanSoundsFolder(): Promise<Sound[]> {
  ensureDirs();
  const known = new Set(getLibrary().sounds.map((sound) => sound.file));
  const created: Sound[] = [];
  for (const name of await fsp.readdir(soundsDir())) {
    if (!AUDIO_EXT.has(path.extname(name).toLowerCase()) || known.has(name)) continue;
    const sound = buildSound(randomUUID(), prettyName(name), name);
    getLibrary().sounds.push(sound);
    created.push(sound);
  }
  if (created.length) {
    log(`[scan] picked up ${created.length} file${created.length === 1 ? '' : 's'} from the sounds folder`);
    await persist(false);
  }
  return created;
}


function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWindow(options: { deferShow?: boolean } = {}): BrowserWindow {
  const created = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    show: false,
    backgroundColor: themeBackgroundFor(getLibrary().settings.themeId),
    autoHideMenuBar: true,
    ...windowChromeFor(process.platform),
    title: 'Sidetone',
    // Without this, Windows shows the Electron logo in Alt-Tab and on the taskbar.
    // Windows takes the .ico so it can pick the 32 px drawing; other systems take the PNG.
    icon: path.join(app.getAppPath(), 'assets', isWindows ? 'app-icon.ico' : 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  created.webContents.on('will-navigate', (event, url) => {
    let target: URL | null = null;
    try {
      target = new URL(url);
    } catch {
      target = null;
    }
    if (!target || target.protocol !== 'app:' || target.host !== 'soundboard') {
      event.preventDefault();
      log('[navigation] blocked navigation away from the app');
    }
  });
  created.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return;
    const frame = event.frame;
    if (!frame) {
      event.preventDefault();
      log(`[navigation] blocked frame navigation from (unknown) to ${event.url}`);
      return;
    }
    const current = frame.url ?? '';
    if (isAllowedPanelFrameNavigation(current, event.url)) return;
    event.preventDefault();
    log(`[navigation] blocked frame navigation from ${current || '(empty)'} to ${event.url}`);
  });
  created.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) extensionManager?.clearPanelOpen();
  });

  setWin(created);
  created.webContents.on('before-input-event', (_event, input) => handleStartupInput(input));
  if (!options.deferShow) created.once('ready-to-show', () => getWin()?.show());
  created.on('closed', () => {
    setWin(null);
  });
  const sendMaximized = (): void => {
    if (created.isDestroyed()) return;
    created.webContents.send('window:maximized', created.isMaximized());
  };
  created.on('maximize', sendMaximized);
  created.on('unmaximize', sendMaximized);
  created.on('enter-full-screen', sendMaximized);
  created.on('leave-full-screen', sendMaximized);
  created.on('close', (event) => {
    if (quitting || !tray || !getLibrary().settings.closeToTray) return;
    event.preventDefault();
    getWin()?.hide();
  });

  created.webContents.on('did-fail-load', (_event, code, description, url) => {
    log(`[load-failed] ${code} ${description} ${url}`);
  });
  let reloading = false;
  created.webContents.on('render-process-gone', (_event, details) => {
    log(`[renderer-gone] ${details.reason}`);
    killChildren();
    const current = getWin();
    if (reloading || details.reason === 'clean-exit' || !current || current.isDestroyed()) return;
    reloading = true;
    setTimeout(() => {
      reloading = false;
      const win = getWin();
      if (win && !win.isDestroyed()) win.reload();
    }, 600);
  });
  created.webContents.on('console-message', (...args: unknown[]) => {
    const payload = args[1] as unknown;
    if (payload && typeof payload === 'object') {
      const details = payload as { message?: string; level?: string };
      log(`[renderer:${details.level ?? 'log'}] ${details.message ?? ''}`);
      return;
    }
    log(`[renderer] ${String(args[2] ?? '')}`);
  });

  void created.loadURL('app://soundboard/index.html');
  return created;
}

/**
 * Load the main window hidden while the startup gate still listens for Escape.
 * If Escape arrives during that load, reload once with safe mode active before
 * showing the window. The gate stays up for a short minimum period so a fast
 * window load cannot skip the key check.
 */
async function createStartupWindow(): Promise<void> {
  const win = createWindow({ deferShow: true });
  await loadStartupWindow(win, {
    watcher: startupInputWatcher,
    isSafeMode: () => safeMode,
    wait: delay,
  });
  startupAcceptingInput = false;
  startupInputWatcher = null;
  if (startupGate && !startupGate.isDestroyed()) startupGate.close();
  startupGate = null;
  if (win.isDestroyed()) return;
  if (!safeMode && process.argv.includes(RESET_THEME_FLAG)) {
    resetAppearance(RESET_THEME_FLAG, 'sync');
    const loaded = waitForWindowLoad(win);
    win.webContents.reload();
    await loaded;
  }
  if (win.isDestroyed()) return;
  win.show();
  win.focus();
}


function watchSoundsFolder(): void {
  ensureDirs();
  const dir = soundsDir();
  fs.watch(dir, { persistent: false }, (_event, filename) => {
    if (!filename) return;
    const name = String(filename);
    const ext = path.extname(name).toLowerCase();
    if (!AUDIO_EXT.has(ext)) return;
    if (writing.has(name) || queued.has(name)) return;
    if (getLibrary().sounds.some((sound) => sound.file === name)) return;

    queued.add(name);
    setTimeout(() => {
      queued.delete(name);
      if (!fs.existsSync(path.join(dir, name))) return;
      if (getLibrary().sounds.some((sound) => sound.file === name)) return;
      const sound = buildSound(randomUUID(), prettyName(name), name);
      getLibrary().sounds.push(sound);
      void persist(false).then(() => getWin()?.webContents.send('sounds:watched', sound));
      log(`[watcher] picked up ${name}`);
    }, 500);
  });
}


let updaterStateReader: (() => UpdateState) | null = null;

/** The last lines of the current log, with the rotated file first when it exists. */
function logTail(): string {
  const chunks: string[] = [];
  for (const file of [`${logPath()}.1`, logPath()]) {
    try {
      const info = fs.statSync(file);
      const start = Math.max(0, info.size - LOG_TAIL_BYTES);
      const handle = fs.openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(info.size - start);
        fs.readSync(handle, buffer, 0, buffer.length, start);
        let text = buffer.toString('utf8');
        // The first line starts mid-entry when the file is longer than the window.
        if (start > 0) text = text.slice(Math.max(0, text.indexOf('\n') + 1));
        chunks.push(text.trimEnd());
      } finally {
        fs.closeSync(handle);
      }
    } catch {
      /* a fresh install may not have a log yet */
    }
  }
  const lines = chunks.join('\n').split('\n').filter(Boolean);
  return lines.slice(-LOG_TAIL_LINES).join('\n') || '(no log lines yet)';
}

function deviceLines(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const lines: string[] = [];
  for (const entry of list.slice(0, 40)) {
    const item = (entry ?? {}) as { kind?: unknown; label?: unknown; deviceId?: unknown };
    const kind = typeof item.kind === 'string' && item.kind ? item.kind : 'device';
    const label =
      typeof item.label === 'string' && item.label.trim()
        ? item.label.replace(/\s+/g, ' ').trim().slice(0, 120)
        : '(name hidden)';
    const id = typeof item.deviceId === 'string' ? item.deviceId.slice(0, 8) : '';
    lines.push(`- ${kind}: ${label}${id ? ` [${id}]` : ''}`);
  }
  return lines;
}

/** A plain-text support report for the "Copy diagnostics" button. */
function diagnosticsReport(devices: unknown): string {
  const update = updaterStateReader?.();
  const settings = getLibrary().settings;
  const count = Array.isArray(devices) ? devices.length : 0;
  const updateLine = update
    ? `Update: ${update.status}, current ${update.currentVersion}, available ${
        update.availableVersion ?? 'none'
      }, progress ${update.progress}%`
    : 'Update: not started';
  return [
    'Sidetone diagnostics',
    `Created: ${new Date().toISOString()}`,
    `App: ${app.getVersion()} (${app.isPackaged ? 'installed' : 'development'})`,
    `OS: ${process.getSystemVersion()} (${process.arch}, ${process.platform})`,
    `Electron: ${process.versions.electron} / Chromium ${process.versions.chrome}`,
    updateLine,
    `Update error: ${update?.error ?? 'none'}`,
    `Sounds: ${getLibrary().sounds.length} | Scenes: ${getLibrary().scenes.length} | Missing files: ${
      missingSoundIds().length
    }`,
    `Routing: board "${settings.boardDeviceLabel || 'system default'}", monitor "${
      settings.monitorDeviceLabel || 'system default'
    }", mic "${settings.micDeviceLabel || 'system default'}"`,
    `Log file: ${logPath()}`,
    '',
    `Audio devices (${count}):`,
    ...(count ? deviceLines(devices) : ['(none reported)']),
    '',
    `Log tail (last ${LOG_TAIL_LINES} lines):`,
    logTail(),
  ].join('\n');
}

function registerIpc(): void {
  const themeQueue = createActionQueue();
  registerSafeModeIpc({
    getSessionMode: currentSessionMode,
    restartNormally: () => restartApp(false),
  });
  ipcMain.handle('window:minimize', () => {
    const win = getWin();
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.handle('window:toggleMaximize', () => {
    const win = getWin();
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('window:close', () => {
    const win = getWin();
    if (win && !win.isDestroyed()) win.close();
  });
  ipcMain.handle('window:isMaximized', () => {
    const win = getWin();
    return Boolean(win && !win.isDestroyed() && win.isMaximized());
  });
  registerLibraryIpc({
    persist,
    applyLoginItem,
    updateTrayMenu,
    showWindow,
    ensureLinuxSink,
    linuxFuseReport,
    diagnosticsReport,
    scanSoundsFolder,
    isThemeAvailable: themeIsAvailable,
    themeBackground: themeBackgroundFor,
    getThemeService: () => themeService,
    getThemeCssStore: () => themeCssStore,
    enqueueTheme: themeQueue,
    sessionMode: currentSessionMode,
  });
  registerThemeIpc({
    service: themeService,
    getLibrary,
    persist,
    setWindowTheme: (themeId) => {
      const win = getWin();
      if (win && typeof win.setBackgroundColor === 'function') win.setBackgroundColor(themeBackgroundFor(themeId));
    },
    log,
    getWin,
    enqueue: themeQueue,
    sessionMode: currentSessionMode,
    userData: app.getPath('userData'),
    ...(themeCssStore ? { cssStore: themeCssStore } : {}),
  });
  registerTtsIpc({ trackChild, persist });
  registerLinkIpc({ trackChild, killTree, persist });
  registerRecordIpc({ persist });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: EXTENSION_PANEL_SCHEME,
    privileges: { standard: true, secure: true },
  },
]);

// Must match the installer's appId so Windows attributes the taskbar button,
// shortcut and startup entry to the installed app.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const resetRequested = argv.includes(RESET_THEME_FLAG);
    const requestedMode = sessionModeFromArgv(argv);
    void app.whenReady().then(() => {
      if (requestedMode.safeMode) {
        restartApp(true);
        return;
      }
      if (resetRequested) resetAppearance(RESET_THEME_FLAG, 'async');
      showWindow();
    });
  });

  app.whenReady().then(async () => {
    log(`[data] folder ${dataMove}`);
    if (!safeMode) {
      startupInputWatcher = createStartupEscapeWatcher();
      startupAcceptingInput = true;
      createStartupGate();
    }
    protocol.handle(EXTENSION_PANEL_SCHEME, (request) =>
      extensionPanelResponse(request.url, async (id) =>
        extensionManager ? extensionManager.panelHtml(id) : null,
      ),
    );
    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      if (relative.startsWith('audio/')) return audioStreamResponse(relative.slice('audio/'.length), request);
      const root = path.resolve(rendererRoot());
      const target = path.resolve(path.join(root, relative));
      const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
      if (target !== root && !target.startsWith(rootPrefix)) return new Response('Not found', { status: 404 });
      try {
        const body = await fsp.readFile(target);
        return new Response(new Uint8Array(body), {
          headers: { 'content-type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream' },
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    });

    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      const win = getWin();
      const fromAppWindow = !!win && !win.isDestroyed() && wc === win.webContents;
      callback(
        fromAppWindow &&
          isAllowedAppPermission({
            permission: String(permission),
            isMainFrame: details?.isMainFrame === true,
            requestingUrl: details?.requestingUrl,
          }),
      );
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const win = getWin();
      const fromAppWindow = !!win && !win.isDestroyed() && wc === win.webContents;
      return (
        fromAppWindow &&
        isAllowedAppPermission({
          permission: String(permission),
          isMainFrame: details?.isMainFrame === true,
          requestingUrl: details?.requestingUrl,
          requestingOrigin,
        })
      );
    });

    // Windows loopback: "System audio" records what the computer plays. The
    // handler picks the primary screen because only its audio is used.
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      // Chromium has no loopback capture on Linux; use a monitor source instead.
      if (!isWindows) return callback({});
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 0, height: 0 },
        });
        callback(sources[0] ? { video: sources[0], audio: 'loopback' } : {});
      } catch {
        callback({});
      }
    });

    const hadExistingAppData = hasExistingAppData(app.getPath('userData'));
    ensureDirs();
    if (!safeMode) {
      const customThemes = createThemeService({ userData: app.getPath('userData'), log });
      themeService = customThemes;
      await customThemes.start().catch((err) => log(`[theme] could not start the theme service: ${(err as Error).message}`));
      themeCssStore = createThemeCssStore({ userData: app.getPath('userData'), log });
    }
    loadLibrary({ isThemeAvailable: themeIsAvailable, preserveThemeId: safeMode });
    if (safeMode) log('[safe-mode] built-in Dark is active; custom themes and CSS are skipped');
    if (!safeMode) applyLoginItem();
    setLastHotkeyFailures(reconcileHotkeys());
    await scanSoundsFolder();
    await fsp
      .rm(path.join(app.getPath('temp'), 'soundboard-link'), { recursive: true, force: true })
      .catch(() => undefined);
    await fsp.rm(ttsDir(), { recursive: true, force: true }).catch(() => undefined);
    await purgeTrash();
    const extensionTestMode = isExtensionTestMode(process.argv, process.env, app.isPackaged);
    const extensionFetch = extensionTestMode
      ? createLocalExtensionFetch(localExtensionFixturesDir(app.getAppPath()))
      : undefined;
    if (extensionTestMode) log('[extensions] test mode: using local fixtures from tests/fixtures/extensions');
    const manager = createExtensionsManager({
      userData: app.getPath('userData'),
      log,
      secretCipher: createSafeStorageCipher(safeStorage),
      sendPanelMessage: (id, message) => {
        const win = getWin();
        if (!win || win.isDestroyed()) return false;
        win.webContents.send('extensions:panelMessage', { id, message });
        return true;
      },
      getLibrary: () => getLibrary(),
      ...(extensionFetch ? { fetchImpl: extensionFetch } : {}),
    });
    extensionManager = manager;
    extensions = manager;
    // Start activation now so the page can wait for it through ready(). The
    // window is still created below without waiting on a slow extension.
    void manager.start().catch((err) => log(`[extensions] could not start: ${(err as Error).message}`));
    registerIpc();
    registerExtensionsIpc(manager);
    const updater = createUpdater({
      log,
      beforeInstall: async () => {
        quitting = true;
        await stopExtensions();
        await stopThemeService();
        installingUpdate = true;
      },
      installFailed: () => {
        quitting = false;
        installingUpdate = false;
        restartExtensionsAfterFailedUpdate();
        restartThemeServiceAfterFailedUpdate();
      },
    });
    updaterStateReader = updater.getState;
    updater.registerIpc();
    const whatsNew = createWhatsNew({
      userData: app.getPath('userData'),
      releasesDir: path.join(app.getAppPath(), 'dist', 'release-notes'),
      currentVersion: app.getVersion(),
      hadExistingInstall: hadExistingAppData,
      log,
    });
    whatsNew.registerIpc();
    await ensureLinuxSink();
    setDeck(
      createDeck({
        userData: app.getPath('userData'),
        appVersion: app.getVersion(),
        log,
        onState: (snapshot) => getWin()?.webContents.send('deck:state', snapshot),
        onAction: (action) => getWin()?.webContents.send('deck:action', action),
      }),
    );
    if (startupInputWatcher) await createStartupWindow();
    else createWindow();
    createTray();
    updater.start();
    if (!safeMode) {
      watchSoundsFolder();
      autoBackups = createAutoBackupRunner({
        getLibrary,
        getDeck,
        soundsDir,
        coversDir,
        autoBackupsDir,
        getThemeService: () => themeService,
        getThemeCssStore: () => themeCssStore,
        log,
      });
      autoBackups.start();
    } else {
      log('[safe-mode] automatic backups are skipped this session');
    }
    const hotkeyFailures = getLastHotkeyFailures();
    if (hotkeyFailures.length) log(`[hotkeys] unavailable: ${hotkeyFailures.join(', ')}`);

    app.on('activate', () => {
      showWindow();
    });
  });

  app.on('before-quit', (event) => {
    quitting = true;
    killChildren();
    // The updater stops extensions and theme writes before it calls quitAndInstall.
    if (installingUpdate) return;
    if (extensionsShutdownDone && themeShutdownDone) return;
    event.preventDefault();
    void Promise.all([stopExtensions(), stopThemeService()]).finally(() => {
      app.quit();
    });
  });

  app.on('will-quit', () => {
    themeService = null;
    themeCssStore = null;
    autoBackups?.stop();
    autoBackups = null;
    getDeck()?.shutdown();
    setDeck(null);
    killChildren();
    tray?.destroy();
    tray = null;
    registeredHotkeys.clear();
    try {
      globalShortcut.unregisterAll();
    } catch {
      /* ignore */
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
