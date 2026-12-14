import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  session,
  shell,
  Tray,
} from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import {
  createPack,
  MAX_PACK_BYTES,
  PACK_FORMAT,
  PACK_VERSION,
  parsePack,
  type PackManifest,
  type PackSound,
} from './library-pack.js';
import { espeakRate, isWindows, parseEspeakVoices, setLinuxAutostart, ytDlpTarget } from './linux.js';
import {
  mergeSpotifyMeta,
  parseSpotifyEmbedPage,
  parseSpotifyLink,
  parseSpotifyOembed,
  parseYtDlpSearch,
  sanitizeSpotifyTrack,
  spotifyFailure,
  spotifySearchQuery,
  type SpotifyLink,
  type SpotifyMatch,
  type SpotifyTrack,
} from './spotify.js';
import { createUpdater, type UpdateState } from './updater.js';
import {
  createProfile,
  MAX_PROFILE_BYTES,
  dedupeGlobalHotkeys,
  globalHotkeyKeys,
  parseProfile,
  PROFILE_EXTENSION,
  PROFILE_FORMAT,
  PROFILE_VERSION,
  type ParsedProfile,
  type ProfileManifest,
  type ProfileSound,
} from './profile-pack.js';
import { moveDataFolder, renameLogFiles, type MoveResult } from './data-move.js';
import {
  createDeck,
  type DeckController,
  type DeckFolderChange,
  type DeckPageChange,
  type DeckSnapshot,
} from './deck.js';
import { navPlan } from './deck-nav.js';
import { readStreamDockBoard } from './deck-import.js';
import { installVbCable } from './vb-cable.js';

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

type Sound = {
  id: string;
  name: string;
  file: string;
  emoji: string;
  color: string;
  volume: number;
  output: 'both' | 'board' | 'monitor';
  playback: 'overlap' | 'restart' | 'exclusive';
  toggle: boolean;
  scene: string;
  hotkey: string;
  trimStart: number;
  trimEnd: number;
  loop: boolean;
  favorite: boolean;
  createdAt: number;
  /** Position used by the manual sort mode; lower comes first. */
  order: number;
  duration: number;
  plays: number;
  speed: number;
  normalize: boolean;
  fadeIn: number;
  fadeOut: number;
  lufs?: number;
  peak?: number;
  /** Singer or band, filled in for tracks that came from Spotify. */
  artist?: string;
  /** Album name, filled in for tracks that came from a Spotify album. */
  album?: string;
  /** Cover art file in the covers folder. */
  cover?: string;
};

type Settings = {
  boardDeviceId: string;
  boardDeviceLabel: string;
  monitorDeviceId: string;
  monitorDeviceLabel: string;
  micDeviceId: string;
  micDeviceLabel: string;
  micPassthrough: boolean;
  micVolume: number;
  duckSounds: boolean;
  duckThreshold: number;
  duckAmount: number;
  sortBy: 'default' | 'name' | 'newest' | 'plays' | 'manual';
  linkFormat: 'mp3' | 'm4a' | 'wav';
  localMonitor: boolean;
  soundsVolume: number;
  masterVolume: number;
  ttsVoice: string;
  ttsRate: number;
  panicHotkey: string;
  showHotkey: string;
  recordHotkey: string;
  recordSourceId: string;
  recordSourceLabel: string;
  recordChannel: 'both' | 'left' | 'right';
  closeToTray: boolean;
  openAtLogin: boolean;
};

type Library = { version: number; sounds: Sound[]; scenes: string[]; settings: Settings };

const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.flac', '.m4a', '.aac', '.webm']);
const AUDIO_EXT_LIST = [...AUDIO_EXT].map((ext) => ext.slice(1));
const PALETTE = ['#7c5cff', '#22b8cf', '#f76707', '#e64980', '#20c997', '#fab005', '#4c6ef5', '#fa5252', '#7048e8', '#15aabf'];
const EMOJIS = ['🔊', '🎵', '😂', '💥', '🎺', '🥁', '👏', '🚨', '🐸', '🎉', '📣', '🤖'];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const rendererRoot = () => path.join(app.getAppPath(), 'dist', 'renderer');
const soundsDir = () => path.join(app.getPath('userData'), 'sounds');
const coversDir = () => path.join(app.getPath('userData'), 'covers');
const libraryPath = () => path.join(app.getPath('userData'), 'library.json');
const backupPath = () => `${libraryPath()}.bak`;
const logPath = () => path.join(app.getPath('userData'), 'sidetone.log');
const LOG_TAIL_BYTES = 24 * 1024;
const LOG_TAIL_LINES = 120;

function log(message: string): void {
  console.log(message);
  try {
    fs.mkdirSync(path.dirname(logPath()), { recursive: true });
    if (fs.existsSync(logPath()) && fs.statSync(logPath()).size > 2 * 1024 * 1024) {
      fs.copyFileSync(logPath(), `${logPath()}.1`);
      fs.writeFileSync(logPath(), '');
    }
    fs.appendFileSync(logPath(), `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* logging must never break the app */
  }
}

const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

function defaultSettings(): Settings {
  return {
    boardDeviceId: '',
    boardDeviceLabel: '',
    monitorDeviceId: '',
    monitorDeviceLabel: '',
    micDeviceId: '',
    micDeviceLabel: '',
    micPassthrough: false,
    micVolume: 1,
    duckSounds: true,
    duckThreshold: -38,
    duckAmount: 0.65,
    sortBy: 'default',
    linkFormat: 'mp3',
    localMonitor: true,
    soundsVolume: 1,
    masterVolume: 1,
    ttsVoice: '',
    ttsRate: 0,
    panicHotkey: 'Control+Alt+Escape',
    showHotkey: '',
    recordHotkey: '',
    recordSourceId: '',
    recordSourceLabel: '',
    recordChannel: 'both',
    closeToTray: true,
    openAtLogin: false,
  };
}

function normalizeSettings(raw: Partial<Settings>): Settings {
  const base = defaultSettings();
  const value = raw ?? {};
  // Older libraries used masterVolume as the pad bus. Keep the loudness those
  // users already had, and introduce the new final master at unity.
  const legacyMaster =
    value.soundsVolume === undefined && typeof value.masterVolume === 'number' && Number.isFinite(value.masterVolume)
      ? Math.max(0, Math.min(1.5, value.masterVolume))
      : null;
  return {
    ...base,
    boardDeviceId: typeof value.boardDeviceId === 'string' ? value.boardDeviceId : '',
    boardDeviceLabel: typeof value.boardDeviceLabel === 'string' ? value.boardDeviceLabel : '',
    monitorDeviceId: typeof value.monitorDeviceId === 'string' ? value.monitorDeviceId : '',
    monitorDeviceLabel: typeof value.monitorDeviceLabel === 'string' ? value.monitorDeviceLabel : '',
    micDeviceId: typeof value.micDeviceId === 'string' ? value.micDeviceId : '',
    micDeviceLabel: typeof value.micDeviceLabel === 'string' ? value.micDeviceLabel : '',
    micPassthrough: value.micPassthrough === true,
    micVolume: Math.max(0, Math.min(1.5, num(value.micVolume, base.micVolume))),
    duckSounds: typeof value.duckSounds === 'boolean' ? value.duckSounds : base.duckSounds,
    duckThreshold: Math.max(-60, Math.min(-20, num(value.duckThreshold, base.duckThreshold))),
    duckAmount: Math.max(0, Math.min(1, num(value.duckAmount, base.duckAmount))),
    sortBy:
      value.sortBy === 'name' || value.sortBy === 'newest' || value.sortBy === 'plays' || value.sortBy === 'manual'
        ? value.sortBy
        : 'default',
    linkFormat: value.linkFormat === 'm4a' || value.linkFormat === 'wav' ? value.linkFormat : 'mp3',
    localMonitor: typeof value.localMonitor === 'boolean' ? value.localMonitor : base.localMonitor,
    soundsVolume: Math.max(0, Math.min(1.5, num(value.soundsVolume, legacyMaster ?? base.soundsVolume))),
    masterVolume:
      legacyMaster !== null
        ? base.masterVolume
        : Math.max(0, Math.min(1.5, num(value.masterVolume, base.masterVolume))),
    ttsVoice: typeof value.ttsVoice === 'string' ? value.ttsVoice : '',
    ttsRate: Math.max(-10, Math.min(10, Math.round(num(value.ttsRate, 0)))),
    panicHotkey: typeof value.panicHotkey === 'string' ? value.panicHotkey : base.panicHotkey,
    showHotkey: typeof value.showHotkey === 'string' ? value.showHotkey.trim() : '',
    recordHotkey: typeof value.recordHotkey === 'string' ? value.recordHotkey.trim() : '',
    recordSourceId: typeof value.recordSourceId === 'string' ? value.recordSourceId : '',
    recordSourceLabel: typeof value.recordSourceLabel === 'string' ? value.recordSourceLabel : '',
    recordChannel:
      value.recordChannel === 'left' || value.recordChannel === 'right' ? value.recordChannel : 'both',
    closeToTray: typeof value.closeToTray === 'boolean' ? value.closeToTray : base.closeToTray,
    openAtLogin: value.openAtLogin === true,
  };
}

function normalizeSound(raw: Partial<Sound>): Sound {
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled',
    file: typeof raw.file === 'string' ? raw.file : '',
    emoji: typeof raw.emoji === 'string' && raw.emoji ? raw.emoji : '🔊',
    color: typeof raw.color === 'string' && raw.color ? raw.color : PALETTE[0],
    volume: Math.max(0, Math.min(2, num(raw.volume, 1))),
    output: raw.output === 'board' || raw.output === 'monitor' ? raw.output : 'both',
    playback: raw.playback === 'restart' || raw.playback === 'exclusive' ? raw.playback : 'overlap',
    toggle: raw.toggle === true,
    scene: typeof raw.scene === 'string' ? raw.scene : '',
    hotkey: typeof raw.hotkey === 'string' ? raw.hotkey : '',
    trimStart: Math.max(0, Math.min(1, num(raw.trimStart, 0))),
    trimEnd: Math.max(0, Math.min(1, num(raw.trimEnd, 1))),
    loop: raw.loop === true,
    favorite: raw.favorite === true,
    createdAt: num(raw.createdAt, Date.now()),
    order: Math.max(0, Math.floor(num(raw.order, 0))),
    duration: Math.max(0, num(raw.duration, 0)),
    plays: Math.max(0, Math.floor(num(raw.plays, 0))),
    speed: Math.max(0.25, Math.min(4, num(raw.speed, 1))),
    normalize: raw.normalize === true,
    fadeIn: Math.max(0, Math.min(5000, num(raw.fadeIn, 0))),
    fadeOut: Math.max(0, Math.min(5000, num(raw.fadeOut, 0))),
    ...(typeof raw.lufs === 'number' && Number.isFinite(raw.lufs) ? { lufs: raw.lufs } : {}),
    ...(typeof raw.peak === 'number' && Number.isFinite(raw.peak) ? { peak: Math.max(0, raw.peak) } : {}),
    ...(typeof raw.artist === 'string' && raw.artist.trim() ? { artist: raw.artist.trim().slice(0, 120) } : {}),
    ...(typeof raw.album === 'string' && raw.album.trim() ? { album: raw.album.trim().slice(0, 120) } : {}),
    ...(typeof raw.cover === 'string' && /^[a-z0-9][a-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/i.test(raw.cover)
      ? { cover: raw.cover }
      : {}),
  };
}

function normalizeLibrary(raw: unknown): Library {
  const value = (raw ?? {}) as Partial<Library>;
  return {
    version: 1,
    sounds: Array.isArray(value.sounds) ? value.sounds.map((sound) => normalizeSound(sound)) : [],
    scenes: Array.isArray(value.scenes) ? value.scenes.filter((scene): scene is string => typeof scene === 'string') : [],
    settings: normalizeSettings((value.settings ?? {}) as Partial<Settings>),
  };
}

let library: Library = { version: 1, sounds: [], scenes: [], settings: defaultSettings() };
let deck: DeckController | null = null;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function showWindow(): void {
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
    void setLinuxAutostart(library.settings.openAtLogin, exec, args).catch((err) => {
      log(`[login] could not update the startup entry: ${(err as Error).message}`);
    });
    return;
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: library.settings.openAtLogin,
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

function updateTrayMenu(): void {
  if (!tray) return;
  const show = library.settings.showHotkey
    ? `Show Sidetone (${library.settings.showHotkey})`
    : 'Show Sidetone';
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: show, click: () => showWindow() },
      { label: 'Stop all sounds', click: () => win?.webContents.send('sound:stop') },
      { label: 'Start/stop recording', click: () => win?.webContents.send('record:toggle') },
      { type: 'separator' },
      {
        label: isWindows ? 'Start with Windows' : 'Start at login',
        type: 'checkbox',
        checked: library.settings.openAtLogin,
        click: (item) => {
          library.settings.openAtLogin = item.checked;
          applyLoginItem();
          void persist(false);
          updateTrayMenu();
          win?.webContents.send('settings:changed', library.settings);
        },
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
      if (win?.isVisible()) win.hide();
      else showWindow();
    });
    updateTrayMenu();
    log('[tray] ready');
  } catch (err) {
    log(`[tray] could not start: ${(err as Error).message}`);
  }
}
const writing = new Set<string>();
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

function ensureDirs(): void {
  fs.mkdirSync(soundsDir(), { recursive: true });
  fs.mkdirSync(coversDir(), { recursive: true });
}

function loadLibrary(): void {
  for (const candidate of [libraryPath(), backupPath()]) {
    try {
      library = normalizeLibrary(JSON.parse(fs.readFileSync(candidate, 'utf8')));
      if (candidate !== libraryPath()) log(`[library] recovered from ${path.basename(candidate)}`);
      return;
    } catch {
      /* try the backup next */
    }
  }
  library = { version: 1, sounds: [], scenes: [], settings: defaultSettings() };
}

let lastHotkeyFailures: string[] = [];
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

  if (library.settings.panicHotkey) {
    want(
      library.settings.panicHotkey,
      'panic',
      () => win?.webContents.send('sound:stop'),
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
      () => win?.webContents.send('record:toggle'),
      `Record (${library.settings.recordHotkey})`,
    );
  }
  for (const sound of library.sounds) {
    if (!sound.hotkey) continue;
    want(sound.hotkey, sound.id, () => win?.webContents.send('sound:trigger', sound.id), `${sound.name} (${sound.hotkey})`);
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
  const task = writeChain.then(async () => {
    ensureDirs();
    const file = libraryPath();
    const temp = `${file}.tmp`;
    await fsp.writeFile(temp, JSON.stringify(library, null, 2), 'utf8');
    try {
      await fsp.copyFile(file, backupPath());
    } catch {
      /* first save: no previous file to back up */
    }
    await fsp.rename(temp, file);
    if (register) lastHotkeyFailures = reconcileHotkeys();
    return lastHotkeyFailures;
  });
  writeChain = task.then(
    () => {},
    () => {},
  );
  return task;
}

function writeLibrarySync(): void {
  ensureDirs();
  const file = libraryPath();
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(library, null, 2), 'utf8');
  try {
    fs.copyFileSync(file, backupPath());
  } catch {
    /* first save */
  }
  fs.renameSync(temp, file);
}

/** Pick up audio files that were dropped into the sounds folder while the app was closed. */
async function scanSoundsFolder(): Promise<Sound[]> {
  ensureDirs();
  const known = new Set(library.sounds.map((sound) => sound.file));
  const created: Sound[] = [];
  for (const name of await fsp.readdir(soundsDir())) {
    if (!AUDIO_EXT.has(path.extname(name).toLowerCase()) || known.has(name)) continue;
    const sound = buildSound(randomUUID(), prettyName(name), name);
    library.sounds.push(sound);
    created.push(sound);
  }
  if (created.length) {
    log(`[scan] picked up ${created.length} file${created.length === 1 ? '' : 's'} from the sounds folder`);
    await persist(false);
  }
  return created;
}

function missingSoundIds(): string[] {
  return library.sounds
    .filter((sound) => sound.file && !fileExists(path.join(soundsDir(), path.basename(sound.file))))
    .map((sound) => sound.id);
}

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'sound'
  );
}

function prettyName(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).replace(/[_-]+/g, ' ').trim();
  return base ? base.slice(0, 80) : 'Sound';
}

function buildSound(id: string, name: string, file: string): Sound {
  return {
    id,
    name,
    file,
    emoji: EMOJIS[Math.floor(Math.random() * EMOJIS.length)],
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    volume: 1,
    output: 'both',
    playback: 'overlap',
    toggle: false,
    scene: '',
    hotkey: '',
    trimStart: 0,
    trimEnd: 1,
    loop: false,
    favorite: false,
    createdAt: Date.now(),
    order: 0,
    duration: 0,
    plays: 0,
    speed: 1,
    normalize: false,
    fadeIn: 0,
    fadeOut: 0,
  };
}

type StoreResult = { sound: Sound | null; duplicate: Sound | null };
type DeleteOutcome = { hotkeyFailures: string[]; token: string | null; count: number };
type PendingDelete = { token: string; items: { sound: Sound; stored: string; index: number }[]; timer: NodeJS.Timeout };

const soundHashes = new Map<string, string>();
const pendingDeletes = new Map<string, PendingDelete>();
const trashRoot = (): string => path.join(app.getPath('userData'), 'trash');
const backupsDir = (): string => path.join(app.getPath('userData'), 'backups');

function hashBytes(data: Buffer): string {
  return createHash('sha1').update(data).digest('hex');
}

/** SHA-1 of every stored file, computed lazily, so the same audio is never added twice. */
async function findDuplicate(hash: string): Promise<Sound | null> {
  for (const sound of library.sounds) {
    if (!sound.file) continue;
    const name = path.basename(sound.file);
    let known = soundHashes.get(name);
    if (!known) {
      try {
        known = hashBytes(await fsp.readFile(path.join(soundsDir(), name)));
      } catch {
        continue;
      }
      soundHashes.set(name, known);
    }
    if (known === hash) return sound;
  }
  return null;
}

async function storeBuffer(originalName: string, data: Buffer, allowDuplicate = false): Promise<StoreResult> {
  const ext = path.extname(originalName).toLowerCase();
  if (!AUDIO_EXT.has(ext)) return { sound: null, duplicate: null };
  const hash = hashBytes(data);
  if (!allowDuplicate) {
    const duplicate = await findDuplicate(hash);
    if (duplicate) return { sound: null, duplicate };
  }
  ensureDirs();
  const id = randomUUID();
  const filename = `${slug(path.basename(originalName, ext))}-${id.slice(0, 8)}${ext}`;
  writing.add(filename);
  await fsp.writeFile(path.join(soundsDir(), filename), data);
  soundHashes.set(filename, hash);
  setTimeout(() => writing.delete(filename), 5000);
  return { sound: buildSound(id, prettyName(originalName), filename), duplicate: null };
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    show: false,
    backgroundColor: '#0d0f14',
    autoHideMenuBar: true,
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

  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    win = null;
  });
  win.on('close', (event) => {
    if (quitting || !tray || !library.settings.closeToTray) return;
    event.preventDefault();
    win?.hide();
  });

  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    log(`[load-failed] ${code} ${description} ${url}`);
  });
  let reloading = false;
  win.webContents.on('render-process-gone', (_event, details) => {
    log(`[renderer-gone] ${details.reason}`);
    killChildren();
    if (reloading || details.reason === 'clean-exit' || !win || win.isDestroyed()) return;
    reloading = true;
    setTimeout(() => {
      reloading = false;
      if (win && !win.isDestroyed()) win.reload();
    }, 600);
  });
  win.webContents.on('console-message', (...args: unknown[]) => {
    const payload = args[1] as unknown;
    if (payload && typeof payload === 'object') {
      const details = payload as { message?: string; level?: string };
      log(`[renderer:${details.level ?? 'log'}] ${details.message ?? ''}`);
      return;
    }
    log(`[renderer] ${String(args[2] ?? '')}`);
  });

  void win.loadURL('app://soundboard/index.html');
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
    if (library.sounds.some((sound) => sound.file === name)) return;

    queued.add(name);
    setTimeout(() => {
      queued.delete(name);
      if (!fs.existsSync(path.join(dir, name))) return;
      if (library.sounds.some((sound) => sound.file === name)) return;
      const sound = buildSound(randomUUID(), prettyName(name), name);
      library.sounds.push(sound);
      void persist(false).then(() => win?.webContents.send('sounds:watched', sound));
      log(`[watcher] picked up ${name}`);
    }, 500);
  });
}

// -------------------------------------------------------------- text to speech

type TtsVoice = { id: string; name: string; culture: string; gender: string; engine: 'sapi' | 'winrt' | 'espeak' };

const TTS_VOICES_PS1 = [
  'param([string]$OutPath)',
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {',
  '  [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name; gender = $_.VoiceInfo.Gender.ToString() }',
  '})',
  '$synth.Dispose()',
  '$json = ConvertTo-Json -InputObject $voices -Compress',
  '[IO.File]::WriteAllText($OutPath, $json, [System.Text.UTF8Encoding]::new($false))',
].join('\n');

/**
 * One long-lived PowerShell process handles every spoken line. Loading the speech
 * assemblies and starting PowerShell costs about half a second, which used to be paid
 * for every utterance; now it is paid once and only the file write remains per line.
 */
const TTS_HOST_PS1 = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$sapi = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$winrtReady = $false',
  '$asTaskGeneric = $null',
  'try {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  '    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq \'IAsyncOperation`1\'',
  '  })[0]',
  '  $winrtReady = $true',
  '} catch { }',
  'function Await($operation, [Type]$resultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)',
  '  $task = $asTask.Invoke($null, @($operation))',
  '  $task.Wait(-1) | Out-Null',
  '  $task.Result',
  '}',
  'function Emit([string]$text) {',
  '  [Console]::Out.WriteLine($text)',
  '  [Console]::Out.Flush()',
  '}',
  'while ($true) {',
  '  $path = [Console]::In.ReadLine()',
  '  if ($null -eq $path) { break }',
  '  $path = $path.Trim()',
  '  if (-not $path) { continue }',
  '  $id = "?"',
  '  try {',
  '    $request = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json',
  '    $id = [string]$request.id',
  '    if ($request.action -ne "speak") { throw "Unknown action." }',
  '    if ($request.engine -eq "winrt") {',
  '      if (-not $winrtReady) { throw "The Windows speech engine is not available." }',
  '      $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
  '      if ($request.voice) {',
  '        $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $request.voice -or $_.DisplayName -eq $request.voice } | Select-Object -First 1',
  '        if ($voice) { $synth.Voice = $voice }',
  '      }',
  '      $synth.Options.SpeakingRate = [double]$request.rate',
  '      $stream = Await ($synth.SynthesizeTextToStreamAsync([string]$request.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
  '      $inputStream = $stream.GetInputStreamAt(0)',
  '      $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($inputStream)',
  '      $out = [System.IO.File]::Create([string]$request.out)',
  '      $netStream.CopyTo($out)',
  '      $out.Dispose(); $netStream.Dispose(); $stream.Dispose(); $synth.Dispose()',
  '    } else {',
  '      $sapi.Rate = [int]$request.rate',
  '      if ($request.voice) { try { $sapi.SelectVoice([string]$request.voice) } catch { } }',
  '      $sapi.SetOutputToWaveFile([string]$request.out)',
  '      try { $sapi.Speak([string]$request.text) } finally { $sapi.SetOutputToNull() }',
  '    }',
  '    Emit ("OK " + $id)',
  '  } catch {',
  '    Emit ("ERR " + $id + " " + ($_.Exception.Message -replace "\\r?\\n", " "))',
  '  }',
  '}',
].join('\n');

const TTS_WINRT_VOICES_PS1 = [
  'param([string]$OutPath)',
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '$voices = @([Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ForEach-Object {',
  '  [pscustomobject]@{ id = $_.Id; name = $_.DisplayName; culture = $_.Language; gender = $_.Gender.ToString() }',
  '})',
  '$json = ConvertTo-Json -InputObject $voices -Compress',
  '[IO.File]::WriteAllText($OutPath, $json, [System.Text.UTF8Encoding]::new($false))',
].join('\n');



const ESPEAK_HINT =
  'Install espeak-ng first: sudo apt install espeak-ng (Debian/Ubuntu) or sudo pacman -S espeak-ng (Arch).';

/** Every espeak-ng call: the voices list and each spoken line. */
function runEspeak(args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('espeak-ng', args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        resolve(String(stdout ?? ''));
        return;
      }
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      reject(new Error(missing ? ESPEAK_HINT : String(stderr).trim() || error.message));
    });
    trackChild(child);
  });
}

async function listEspeakVoices(): Promise<TtsVoice[]> {
  return parseEspeakVoices(await runEspeak(['--voices'], 15000)).map((voice) => ({
    ...voice,
    engine: 'espeak' as const,
  }));
}

/** espeak-ng writes a WAV, so one line serves both the preview and a saved pad. */
async function synthesizeEspeak(text: string, voice: string, rate: number): Promise<Buffer> {
  await fsp.mkdir(ttsDir(), { recursive: true });
  const id = randomUUID();
  const textFile = path.join(ttsDir(), `line-${id}.txt`);
  const outFile = path.join(ttsDir(), `voice-${id}.wav`);
  await fsp.writeFile(textFile, text, 'utf8');
  try {
    // The text travels in a file, so a leading dash can never become a flag.
    await runEspeak(['-v', voice || 'en', '-s', String(espeakRate(rate)), '-w', outFile, '-f', textFile], 60000);
    return await fsp.readFile(outFile);
  } finally {
    await fsp.unlink(textFile).catch(() => undefined);
    await fsp.unlink(outFile).catch(() => undefined);
  }
}

let ttsVoiceCache: TtsVoice[] | null = null;
let ttsHost: ChildProcess | null = null;
let ttsHostStarting: Promise<ChildProcess> | null = null;
let ttsHostScriptPath: string | null = null;
let ttsHostBuffer = '';
let ttsHostJob: {
  id: string;
  resolve: () => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
} | null = null;
let ttsChain: Promise<unknown> = Promise.resolve();

function ttsDir(): string {
  return path.join(app.getPath('temp'), 'soundboard-tts');
}

function runPowerShellFile(script: string, args: string[], timeout: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      { windowsHide: true, timeout },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        const detail = String(stderr ?? '').trim() || error.message;
        reject(new Error(detail));
      },
    );
    trackChild(child);
  });
}

async function writeTtsScript(name: string, contents: string): Promise<string> {
  const dir = ttsDir();
  await fsp.mkdir(dir, { recursive: true });
  const target = path.join(dir, name);
  // Rewriting the same script on every call made antivirus rescan a fresh .ps1 each time.
  const existing = await fsp.readFile(target, 'utf8').catch(() => null);
  if (existing !== contents) await fsp.writeFile(target, contents, 'utf8');
  return target;
}

function stopTtsHost(message: string): void {
  const host = ttsHost;
  ttsHost = null;
  ttsHostBuffer = '';
  if (host) {
    try {
      host.kill();
    } catch {
      /* already gone */
    }
  }
  const job = ttsHostJob;
  ttsHostJob = null;
  if (job) {
    clearTimeout(job.timer);
    job.reject(new Error(message));
  }
}

function handleTtsHostLine(line: string): void {
  const job = ttsHostJob;
  if (!job) return;
  if (line === `OK ${job.id}`) {
    ttsHostJob = null;
    clearTimeout(job.timer);
    job.resolve();
    return;
  }
  const failure = line.match(/^ERR\s+(\S+)\s*(.*)$/);
  if (failure && failure[1] === job.id) {
    ttsHostJob = null;
    clearTimeout(job.timer);
    job.reject(new Error(failure[2].trim() || 'Text to speech failed.'));
  }
}

async function startTtsHost(): Promise<ChildProcess> {
  if (!isWindows) throw new Error('The Windows speech host is not used on Linux.');
  ttsHostScriptPath = ttsHostScriptPath ?? (await writeTtsScript('tts-host.ps1', TTS_HOST_PS1));
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ttsHostScriptPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  ttsHost = child;
  ttsHostBuffer = '';
  log('[tts] started the speech engine');
  child.stdout?.on('data', (chunk: Buffer) => {
    ttsHostBuffer += chunk.toString('utf8');
    const lines = ttsHostBuffer.split(/\r?\n/);
    ttsHostBuffer = lines.pop() ?? '';
    for (const line of lines) handleTtsHostLine(line.trim());
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    const first = String(chunk).trim().split(/\r?\n/)[0];
    if (first) log(`[tts] ${first}`);
  });
  child.on('error', (err) => {
    if (ttsHost === child) stopTtsHost(`The speech engine could not start: ${err.message}`);
  });
  child.on('exit', (code) => {
    if (ttsHost === child) stopTtsHost(`The speech engine stopped (code ${code}).`);
  });
  trackChild(child);
  return child;
}

/** Starts the host once and hands the same process to every later line. */
function ensureTtsHost(): Promise<ChildProcess> {
  if (ttsHost && !ttsHost.killed && ttsHost.exitCode === null) return Promise.resolve(ttsHost);
  if (!ttsHostStarting) {
    ttsHostStarting = startTtsHost().finally(() => {
      ttsHostStarting = null;
    });
  }
  return ttsHostStarting;
}

async function runTtsHostJob(request: {
  action: 'speak';
  text: string;
  voice: string;
  engine: 'sapi' | 'winrt';
  rate: number;
  out: string;
}): Promise<void> {
  const host = await ensureTtsHost();
  const id = randomUUID();
  const file = path.join(ttsDir(), `job-${id}.json`);
  await fsp.mkdir(ttsDir(), { recursive: true });
  await fsp.writeFile(file, JSON.stringify({ id, ...request }), 'utf8');
  try {
    await new Promise<void>((resolve, reject) => {
      if (!host.stdin || host.stdin.destroyed) {
        reject(new Error('The speech engine is not running.'));
        return;
      }
      const timer = setTimeout(() => stopTtsHost('Text to speech took too long.'), 60000);
      ttsHostJob = { id, resolve, reject, timer };
      host.stdin.write(`${file}\n`, (error) => {
        if (error) stopTtsHost(`Could not reach the speech engine: ${error.message}`);
      });
    });
  } finally {
    await fsp.unlink(file).catch(() => undefined);
  }
}

async function readTtsVoices(
  scriptName: string,
  script: string,
  engine: 'sapi' | 'winrt',
): Promise<TtsVoice[]> {
  const scriptPath = await writeTtsScript(scriptName, script);
  const outPath = path.join(ttsDir(), `${engine}-${randomUUID()}.json`);
  try {
    await runPowerShellFile(scriptPath, [outPath], 25000);
    const parsed = JSON.parse(await fsp.readFile(outPath, 'utf8')) as unknown;
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    return list
      .map((entry) => (entry ?? {}) as Record<string, unknown>)
      .filter((entry) => typeof entry.name === 'string' && entry.name)
      .map((entry) => ({
        id: engine === 'sapi' ? String(entry.name) : String(entry.id ?? entry.name),
        name: String(entry.name),
        culture: String(entry.culture ?? ''),
        gender: String(entry.gender ?? ''),
        engine,
      }));
  } finally {
    await fsp.unlink(outPath).catch(() => undefined);
  }
}

async function listTtsVoices(force = false): Promise<TtsVoice[]> {
  if (force) ttsVoiceCache = null;
  if (ttsVoiceCache) return ttsVoiceCache;
  if (!isWindows) {
    ttsVoiceCache = await listEspeakVoices();
    return ttsVoiceCache;
  }

  // SAPI5 (System.Speech) sees the old desktop voices; the modern Windows speech pack voices
  // (including the Dutch one) are only exposed through the WinRT synthesizer.
  const [sapi, winrt] = await Promise.all([
    readTtsVoices('voices.ps1', TTS_VOICES_PS1, 'sapi').catch(() => [] as TtsVoice[]),
    readTtsVoices('winrt-voices.ps1', TTS_WINRT_VOICES_PS1, 'winrt').catch(() => [] as TtsVoice[]),
  ]);

  const seen = new Set(
    winrt.map((voice) => `${voice.name.replace(/ desktop$/i, '')}|${voice.culture}`.toLowerCase()),
  );
  const merged: TtsVoice[] = [...winrt];
  for (const voice of sapi) {
    const key = `${voice.name.replace(/ desktop$/i, '')}|${voice.culture}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(voice);
  }
  merged.sort((a, b) => a.culture.localeCompare(b.culture) || a.name.localeCompare(b.name));
  ttsVoiceCache = merged;
  return merged;
}

async function synthesizeTtsNow(
  text: string,
  voice: string,
  engine: TtsVoice['engine'],
  rate: number,
): Promise<Uint8Array> {
  if (!isWindows) return new Uint8Array(await synthesizeEspeak(text, voice, rate));
  const id = randomUUID();
  const outPath = path.join(ttsDir(), `voice-${id}.wav`);
  const winrt = engine === 'winrt';
  const speakingRate = winrt ? Math.max(0.5, Math.min(2, 1 + rate / 10)) : rate;
  try {
    await runTtsHostJob({
      action: 'speak',
      text,
      voice,
      engine: winrt ? 'winrt' : 'sapi',
      rate: speakingRate,
      out: outPath,
    });
    const wav = await fsp.readFile(outPath);
    return new Uint8Array(wav);
  } finally {
    await fsp.unlink(outPath).catch(() => undefined);
  }
}

function synthesizeTts(
  text: string,
  voice: string,
  engine: TtsVoice['engine'],
  rate: number,
): Promise<Uint8Array> {
  // The host handles one line at a time, so overlapping calls queue instead of mixing output.
  const run = (): Promise<Uint8Array> => synthesizeTtsNow(text, voice, engine, rate);
  const job = ttsChain.then(run, run);
  ttsChain = job.then(
    () => {},
    () => {},
  );
  return job;
}

// ------------------------------------------------------------ link importer

type LinkFormat = 'mp3' | 'm4a' | 'wav';
type LinkInfo = {
  title: string;
  uploader: string;
  duration: number;
  filesize: number | null;
  ext: string;
  live: boolean;
};

const FFMPEG_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz';

const YTDLP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const YTDLP_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LINK_TIMEOUT_MS = 15 * 60 * 1000;
let lastYtDlpCheck = 0;
const LINK_MAX_BYTES = 60 * 1024 * 1024;
const LINK_TOO_BIG = 'That source is larger than 60 MB. Use a shorter video or a lower-bitrate audio source.';
const LINK_PROGRESS_TEMPLATE =
  'download:PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s';
const UNDO_WINDOW_MS = 30_000;

let linkBusy = false;
let linkChild: ChildProcess | null = null;
let linkCancelled = false;
let linkWorkerPid: number | null = null;

/**
 * yt-dlp.exe is a PyInstaller one-file launcher: the real download runs in a child
 * process, so killing the launcher on its own leaves the transfer running. Find the
 * worker while the download starts, so the size cap can terminate it immediately.
 */
function lookupYtDlpWorker(launcherPid: number, onPid: (pid: number | null) => void): ChildProcess | null {
  if (process.platform !== 'win32' || !launcherPid) return null;
  const script = [
    `$parent = ${launcherPid}`,
    '$deadline = (Get-Date).AddSeconds(120)',
    'while ((Get-Date) -lt $deadline) {',
    '  $c = Get-CimInstance Win32_Process -Filter "ParentProcessId=$parent" -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq \'yt-dlp.exe\' } | Select-Object -First 1',
    '  if ($c) { [Console]::Out.WriteLine($c.ProcessId); exit 0 }',
    '  Start-Sleep -Milliseconds 150',
    '}',
  ].join('; ');
  const helper = execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
    { windowsHide: true, timeout: 130000 },
    (_error, stdout) => {
      const pid = Number(String(stdout ?? '').trim());
      onPid(Number.isInteger(pid) && pid > 0 ? pid : null);
    },
  );
  trackChild(helper);
  return helper;
}

function killLinkWorker(): void {
  if (!linkWorkerPid) return;
  try {
    process.kill(linkWorkerPid, 'SIGKILL');
  } catch {
    /* already gone */
  }
  linkWorkerPid = null;
}

const binDir = (): string => path.join(app.getPath('userData'), 'bin');

function notifyLink(message: string): void {
  win?.webContents.send('link:status', message);
}

function fileExists(file: string): boolean {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

async function fetchBytes(url: string, label: string): Promise<Buffer> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      notifyLink(`Downloading ${label}…`);
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) throw new Error(`Could not download ${label} (HTTP ${response.status}).`);
      return Buffer.from(await response.arrayBuffer());
    } catch (err) {
      lastError = err as Error;
      if (attempt === 1) {
        notifyLink(`${label} download failed — retrying once…`);
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }
  }
  throw lastError ?? new Error(`Could not download ${label}.`);
}

async function installYtDlp(exe: string): Promise<void> {
  const bytes = await fetchBytes(ytDlpTarget().url, 'the YouTube downloader (yt-dlp)');
  await fsp.mkdir(binDir(), { recursive: true });
  await fsp.writeFile(exe, bytes);
  // Linux will not run a download without the execute bit.
  if (!isWindows) await fsp.chmod(exe, 0o755);
}

async function updateYtDlp(): Promise<string> {
  const exe = path.join(binDir(), ytDlpTarget().file);
  if (!fileExists(exe)) {
    await installYtDlp(exe);
    return 'Downloaded the latest yt-dlp.';
  }
  notifyLink('Updating yt-dlp…');
  return new Promise<string>((resolve, reject) => {
    const child = execFile(exe, ['-U'], { windowsHide: true, timeout: 60000 }, (error, stdout, stderr) => {
      const text = `${stdout ?? ''}${stderr ?? ''}`.trim();
      if (error) reject(new Error(text || error.message));
      else resolve(text.split(/\r?\n/).filter(Boolean).pop() ?? 'yt-dlp is up to date.');
    });
    trackChild(child);
  });
}

async function ensureYtDlp(): Promise<string> {
  const exe = path.join(binDir(), ytDlpTarget().file);
  if (!fileExists(exe)) {
    await installYtDlp(exe);
    lastYtDlpCheck = Date.now();
    return exe;
  }
  try {
    const stat = await fsp.stat(exe);
    const old = Date.now() - stat.mtimeMs > YTDLP_MAX_AGE_MS;
    const unchecked = Date.now() - lastYtDlpCheck > YTDLP_CHECK_INTERVAL_MS;
    if (old || unchecked) {
      notifyLink('Checking yt-dlp for updates…');
      await updateYtDlp().catch((err) => log(`[yt-dlp] update check failed: ${(err as Error).message}`));
      lastYtDlpCheck = Date.now();
    }
  } catch {
    /* keep the existing binary */
  }
  return exe;
}

async function ensureFfmpeg(): Promise<string> {
  if (!isWindows) {
    // Distro packages put ffmpeg in PATH; yt-dlp finds it there by itself.
    try {
      await new Promise<void>((resolve, reject) => {
        const child = execFile('ffmpeg', ['-version'], { timeout: 15000 }, (error) =>
          error ? reject(error) : resolve(),
        );
        trackChild(child);
      });
      return '';
    } catch {
      throw new Error(
        'ffmpeg is not installed. Install it: sudo apt install ffmpeg (Debian/Ubuntu) or sudo pacman -S ffmpeg (Arch).',
      );
    }
  }
  const exe = path.join(binDir(), 'ffmpeg.exe');
  if (fileExists(exe)) return exe;
  const gz = await fetchBytes(FFMPEG_URL, 'the audio converter (ffmpeg)');
  const bytes = zlib.gunzipSync(gz);
  await fsp.mkdir(binDir(), { recursive: true });
  await fsp.writeFile(exe, bytes);
  return exe;
}

function looksFixableByUpdate(message: string): boolean {
  return /unable to extract|extractor|http error (?:403|410|429)|sign in to confirm|nsig|player response|no video formats|requested format|javascript|challenge/i.test(
    message,
  );
}

async function inspectLink(url: string): Promise<LinkInfo> {
  const exe = await ensureYtDlp();
  notifyLink('Reading link metadata…');
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = trackChild(
      execFile(
        exe,
        ['-J', '--no-playlist', '--playlist-items', '1', '--no-warnings', url],
        { windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
        (error, output, stderr) => {
          const text = `${output ?? ''}${stderr ?? ''}`.trim();
          if (error) reject(new Error(text || error.message));
          else resolve(output ?? '');
        },
      ),
    );
    linkChild = child;
  });
  linkChild = null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('yt-dlp returned unreadable metadata for that link.');
  }
  const root = (parsed ?? {}) as Record<string, unknown>;
  const first = root._type === 'playlist' && Array.isArray(root.entries) ? root.entries[0] : root;
  const info = (first ?? {}) as Record<string, unknown>;
  const size = typeof info.filesize === 'number' ? info.filesize : info.filesize_approx;
  return {
    title: typeof info.title === 'string' && info.title.trim() ? info.title.trim() : 'Untitled',
    uploader:
      typeof info.uploader === 'string'
        ? info.uploader
        : typeof info.channel === 'string'
          ? info.channel
          : '',
    duration: typeof info.duration === 'number' && Number.isFinite(info.duration) ? info.duration : 0,
    filesize: typeof size === 'number' && Number.isFinite(size) ? size : null,
    ext: typeof info.ext === 'string' ? info.ext : '',
    live: info.is_live === true || info.live_status === 'is_live',
  };
}

async function downloadFromLink(url: string, format: LinkFormat, meta?: LinkMeta): Promise<Sound> {
  const exe = await ensureYtDlp();
  try {
    return await downloadWithYtDlp(exe, url, format, meta);
  } catch (err) {
    const message = (err as Error).message;
    if (/max-filesize|larger than .*mb/i.test(message)) {
      throw new Error(LINK_TOO_BIG);
    }
    if (/requested format is not available/i.test(message)) {
      const info = await inspectLink(url).catch(() => null);
      if (info && info.filesize !== null && info.filesize > LINK_MAX_BYTES) {
        throw new Error(LINK_TOO_BIG);
      }
    }
    if (linkCancelled || !looksFixableByUpdate(message)) throw err;
    notifyLink('The download failed — updating yt-dlp and retrying once…');
    try {
      await updateYtDlp();
    } catch (updateErr) {
      log(`[yt-dlp] retry update failed: ${(updateErr as Error).message}`);
    }
    lastYtDlpCheck = Date.now();
    return downloadWithYtDlp(path.join(binDir(), ytDlpTarget().file), url, format, meta);
  }
}

async function rejectOversizedDirectSource(url: string): Promise<void> {
  let length = 0;
  let type = '';
  let responseUrl = url;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return;
    length = Number(response.headers.get('content-length') ?? 0);
    type = (response.headers.get('content-type') ?? '').toLowerCase();
    responseUrl = response.url || url;
  } catch {
    // HEAD may be unsupported; yt-dlp still enforces known format sizes.
    return;
  }
  if (!Number.isFinite(length) || length <= LINK_MAX_BYTES) return;
  let ext = '';
  try {
    ext = path.extname(new URL(responseUrl).pathname).toLowerCase();
  } catch {
    /* keep the content-type check */
  }
  if (type.startsWith('audio/') || type.startsWith('video/') || AUDIO_EXT.has(ext)) {
    throw new Error(LINK_TOO_BIG);
  }
}

async function downloadWithYtDlp(
  ytDlp: string,
  url: string,
  format: LinkFormat,
  meta?: LinkMeta,
): Promise<Sound> {
  await rejectOversizedDirectSource(url);
  const ffmpegDir = format === 'm4a' ? '' : await ensureFfmpeg();
  const workDir = path.join(app.getPath('temp'), 'soundboard-link', randomUUID());
  await fsp.mkdir(workDir, { recursive: true });
  try {
    const args = [
      '--no-playlist',
      '--playlist-items',
      '1',
      '--max-filesize',
      '60M',
      '--newline',
      '--progress-template',
      LINK_PROGRESS_TEMPLATE,
      '--no-warnings',
      ...(isWindows ? ['--windows-filenames'] : []),
      '-o',
      path.join(workDir, '%(title).90s.%(ext)s'),
    ];
    if (format === 'm4a') {
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio');
    } else {
      args.push('-x', '--audio-format', format, '--audio-quality', '0');
      if (ffmpegDir) args.push('--ffmpeg-location', ffmpegDir);
    }
    args.push(url);

    notifyLink('Fetching the link…');
    linkCancelled = false;
    linkWorkerPid = null;
    await new Promise<void>((resolve, reject) => {
      // Detached on Linux gives the download its own process group, so a cancel
      // also stops the ffmpeg that yt-dlp starts.
      const child = trackChild(spawn(ytDlp, args, { windowsHide: true, detached: !isWindows }));
      linkChild = child;
      let lookupActive = true;
      const workerLookup = lookupYtDlpWorker(child.pid ?? 0, (pid) => {
        // Ignore a lookup that finishes after this download, so a reused PID is never killed later.
        if (lookupActive) linkWorkerPid = pid;
      });
      let error = '';
      let oversize = '';
      let settled = false;
      const timer = setTimeout(() => {
        linkCancelled = true;
        killTree(child);
      }, LINK_TIMEOUT_MS);
      const finish = (action: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lookupActive = false;
        workerLookup?.kill();
        linkWorkerPid = null;
        linkChild = null;
        action();
      };
      let carry = '';
      const inspect = (chunk: Buffer): void => {
        const text = carry + chunk.toString();
        const lines = text.split(/\r?\n/);
        carry = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          if (line.includes('ERROR:')) error = line.trim();
          if (/File is larger than max-filesize/i.test(line)) {
            oversize = LINK_TOO_BIG;
            notifyLink('Source is larger than 60 MB.');
            continue;
          }
          const progress = line.match(/^PROGRESS\s+(\S+)\s+(\S+)\s+(\S+)/);
          if (progress) {
            const downloaded = Number(progress[1]);
            const total = Number(progress[2]) || Number(progress[3]) || 0;
            // --max-filesize cannot see a size the site hides; the byte counter can.
            if (Number.isFinite(downloaded) && downloaded > LINK_MAX_BYTES) {
              if (!oversize) {
                oversize = LINK_TOO_BIG;
                log(`[link] stopping the download at ${downloaded} bytes (over the ${LINK_MAX_BYTES} byte limit)`);
                notifyLink('Over 60 MB — stopping the download.');
                killLinkWorker();
                killTree(child);
              }
              continue;
            }
            if (Number.isFinite(downloaded)) {
              if (total > 0) notifyLink(`Downloading… ${Math.min(99, Math.floor((downloaded / total) * 100))}%`);
              else notifyLink(`Downloading… ${(downloaded / (1024 * 1024)).toFixed(1)} MB`);
            }
            continue;
          }
          const legacy = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (legacy) notifyLink(`Downloading… ${legacy[1]}%`);
          else if (line.includes('[ExtractAudio]')) notifyLink('Converting to audio…');
        }
      };
      child.stdout.on('data', inspect);
      child.stderr.on('data', inspect);
      child.on('error', (err) => finish(() => reject(err)));
      child.on('close', (code) => {
        if (linkCancelled) finish(() => reject(new Error('Download cancelled.')));
        else if (oversize) finish(() => reject(new Error(oversize)));
        else if (code === 0) finish(resolve);
        else finish(() => reject(new Error(error || `yt-dlp stopped with code ${code}.`)));
      });
    });

    const produced = (await fsp.readdir(workDir)).filter((name) => AUDIO_EXT.has(path.extname(name).toLowerCase()));
    if (!produced.length) throw new Error('The link did not produce an audio file.');
    const fileName = produced[0];
    const fullPath = path.join(workDir, fileName);
    const stat = await fsp.stat(fullPath);
    if (stat.size > LINK_MAX_BYTES) {
      log(`[link] rejected ${fileName}: ${stat.size} bytes (over the ${LINK_MAX_BYTES} byte limit)`);
      throw new Error(LINK_TOO_BIG);
    }
    const stored = await storeBuffer(fileName, await fsp.readFile(fullPath));
    if (stored.duplicate) throw new Error(`That audio is already in the library as “${stored.duplicate.name}”.`);
    if (!stored.sound) throw new Error('The downloaded file is not a supported audio format.');
    const sound = stored.sound;
    if (meta) {
      if (meta.title) sound.name = meta.title.slice(0, 80);
      if (meta.artist) sound.artist = meta.artist.slice(0, 120);
      if (meta.album) sound.album = meta.album.slice(0, 120);
      if (/^cover-[a-f0-9]{12}\.(?:jpg|png|webp)$/.test(meta.cover)) sound.cover = meta.cover;
      // Store the file under the track name, not the title of the video it came from.
      const ext = path.extname(sound.file);
      const clean = `${slug(meta.title)}-${sound.id.slice(0, 8)}${ext}`;
      if (clean !== sound.file) {
        try {
          await fsp.rename(path.join(soundsDir(), sound.file), path.join(soundsDir(), clean));
          soundHashes.delete(sound.file);
          sound.file = clean;
        } catch (err) {
          log(`[spotify] kept the download name: ${(err as Error).message}`);
        }
      }
    }
    library.sounds.push(sound);
    await persist(false);
    notifyLink('Added to the library.');
    return sound;
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ------------------------------------------------------------ spotify importer

/** Extra details a Spotify track adds on top of the downloaded audio. */
type LinkMeta = { title: string; artist: string; album: string; cover: string };

type SpotifyPreview = {
  kind: string;
  name: string;
  owner: string;
  /** The cover as a data URL, so the window can show it without a remote image. */
  cover: string;
  /** The stored cover file, reused for every imported track. */
  coverFile: string;
  tracks: SpotifyTrack[];
  ignored: number;
};

const SPOTIFY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sidetone/1.0';
const SPOTIFY_PAGE_MAX_BYTES = 4 * 1024 * 1024;
const COVER_MAX_BYTES = 4 * 1024 * 1024;

async function spotifyRequest(url: string, accept: string): Promise<{ bytes: Buffer; type: string }> {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': SPOTIFY_UA, accept },
  });
  if (!response.ok) throw new Error(`Spotify did not answer that link (HTTP ${response.status}).`);
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > SPOTIFY_PAGE_MAX_BYTES) throw new Error('The Spotify answer is too large to read.');
  return { bytes, type };
}

async function fetchSpotifyJson(url: string): Promise<unknown> {
  const { bytes } = await spotifyRequest(url, 'application/json');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('Spotify sent an unreadable answer for that link.');
  }
}

/**
 * Fetch cover art once: keep a file for the library and a data URL for the panel.
 * The file name comes from the URL, so every track of one album shares a cover.
 */
async function fetchCover(url: string): Promise<{ dataUrl: string; file: string }> {
  if (!/^https?:\/\//i.test(url)) return { dataUrl: '', file: '' };
  try {
    const { bytes, type } = await spotifyRequest(url, 'image/*');
    if (!type.startsWith('image/') || !bytes.length || bytes.length > COVER_MAX_BYTES) {
      return { dataUrl: '', file: '' };
    }
    const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : '.jpg';
    const file = `cover-${createHash('sha1').update(url).digest('hex').slice(0, 12)}${ext}`;
    await fsp.mkdir(coversDir(), { recursive: true });
    await fsp.writeFile(path.join(coversDir(), file), bytes);
    return { dataUrl: `data:${type.split(';')[0]};base64,${bytes.toString('base64')}`, file };
  } catch (err) {
    log(`[spotify] could not load the cover: ${(err as Error).message}`);
    return { dataUrl: '', file: '' };
  }
}

/** Read the details only: Spotify sends no downloadable audio for a track. */
async function inspectSpotify(link: SpotifyLink): Promise<SpotifyPreview> {
  notifyLink('Reading the Spotify link…');
  const oembed = parseSpotifyOembed(
    await fetchSpotifyJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(link.url)}`),
  );
  const page = await spotifyRequest(`https://open.spotify.com/embed/${link.kind}/${link.id}`, 'text/html');
  const collection = mergeSpotifyMeta(parseSpotifyEmbedPage(page.bytes.toString('utf8')), oembed);
  const cover = await fetchCover(collection.coverUrl || oembed.coverUrl);
  return {
    kind: collection.kind,
    name: collection.name || oembed.title,
    owner: collection.owner,
    cover: cover.dataUrl,
    coverFile: cover.file,
    tracks: collection.tracks,
    ignored: collection.ignored,
  };
}

/** Ask yt-dlp for the same music, so the user can pick the right result. */
async function searchSpotifyTrack(track: SpotifyTrack): Promise<SpotifyMatch[]> {
  const exe = await ensureYtDlp();
  const query = spotifySearchQuery(track);
  notifyLink(`Searching for “${track.title}”…`);
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = trackChild(
      execFile(
        exe,
        ['-J', '--flat-playlist', '--no-warnings', '--playlist-end', '5', `ytsearch5:${query}`],
        { windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024 },
        (error, output, stderr) => {
          const text = `${output ?? ''}${stderr ?? ''}`.trim();
          if (error) reject(new Error(text || error.message));
          else resolve(output ?? '');
        },
      ),
    );
    linkChild = child;
  });
  linkChild = null;
  return parseYtDlpSearch(stdout);
}

function packSoundFrom(sound: Sound): PackSound {
  return {
    file: path.basename(sound.file),
    name: sound.name,
    emoji: sound.emoji,
    color: sound.color,
    volume: sound.volume,
    output: sound.output,
    playback: sound.playback,
    toggle: sound.toggle,
    collection: sound.scene,
    trimStart: sound.trimStart,
    trimEnd: sound.trimEnd,
    loop: sound.loop,
    favorite: sound.favorite,
    createdAt: sound.createdAt,
    duration: sound.duration,
    speed: sound.speed,
    normalize: sound.normalize,
    fadeIn: sound.fadeIn,
    fadeOut: sound.fadeOut,
    ...(sound.lufs !== undefined ? { lufs: sound.lufs } : {}),
    ...(sound.peak !== undefined ? { peak: sound.peak } : {}),
  };
}

function cleanCollectionName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().slice(0, 24) : '';
  if (!name || /^(all|favorites)$/i.test(name)) return '';
  return name;
}

function uniqueCollections(values: unknown[]): string[] {
  const seen = new Set<string>();
  const collections: string[] = [];
  for (const value of values) {
    const name = cleanCollectionName(value);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    collections.push(name);
  }
  return collections;
}

function profileSoundFrom(sound: Sound): ProfileSound {
  return {
    ...packSoundFrom(sound),
    id: sound.id,
    hotkey: sound.hotkey,
    order: sound.order,
    plays: sound.plays,
  };
}

type ProfileBundle = { manifest: ProfileManifest; audio: Map<string, Buffer>; missing: number };

async function bundleCurrentProfile(): Promise<ProfileBundle> {
  const audio = new Map<string, Buffer>();
  const sounds: ProfileSound[] = [];
  let missing = 0;
  for (const sound of library.sounds) {
    if (!sound.file) {
      missing += 1;
      continue;
    }
    const name = path.basename(sound.file);
    try {
      audio.set(name, await fsp.readFile(path.join(soundsDir(), name)));
    } catch {
      missing += 1;
      continue;
    }
    sounds.push(profileSoundFrom(sound));
  }
  return {
    manifest: {
      format: PROFILE_FORMAT,
      version: PROFILE_VERSION,
      app: 'Sidetone',
      exportedAt: new Date().toISOString(),
      settings: library.settings as unknown as Record<string, unknown>,
      collections: [...library.scenes],
      sounds,
      // The pages and folders of the deck travel with the profile, so a board
      // comes back on another PC with the same keys, names and folders.
      deck: deck?.profile() ?? null,
    },
    audio,
    missing,
  };
}

function backupStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function deleteSoundsById(ids: string[]): Promise<DeleteOutcome> {
  const wanted = new Set(ids);
  const removed = library.sounds.filter((sound) => wanted.has(sound.id));
  if (!removed.length) return { hotkeyFailures: lastHotkeyFailures, token: null, count: 0 };

  const indexes = new Map(library.sounds.map((sound, index) => [sound.id, index] as const));
  const token = randomUUID();
  const dir = path.join(trashRoot(), token);
  if (removed.some((sound) => sound.file)) await fsp.mkdir(dir, { recursive: true }).catch(() => undefined);

  // The files wait in an app-side trash folder for the undo window, then move to the
  // Windows Recycle Bin. Undo is therefore a rename, not a re-download.
  const items: PendingDelete['items'] = [];
  for (const sound of removed) {
    const index = indexes.get(sound.id) ?? library.sounds.length;
    const stored = sound.file ? path.basename(sound.file) : '';
    if (!stored) {
      items.push({ sound, stored: '', index });
      continue;
    }
    try {
      await fsp.rename(path.join(soundsDir(), stored), path.join(dir, stored));
      items.push({ sound, stored, index });
    } catch {
      // The file was already gone; the library entry can still be restored.
      items.push({ sound, stored: '', index });
    }
    soundHashes.delete(stored);
  }

  library.sounds = library.sounds.filter((sound) => !wanted.has(sound.id));
  const timer = setTimeout(() => void finalizeDelete(token), UNDO_WINDOW_MS);
  timer.unref();
  pendingDeletes.set(token, { token, items, timer });
  return {
    hotkeyFailures: await persist(removed.some((sound) => sound.hotkey)),
    token,
    count: removed.length,
  };
}

async function undoDeleteById(token: string): Promise<{
  hotkeyFailures: string[];
  restored: { sound: Sound; index: number }[];
}> {
  const pending = pendingDeletes.get(token);
  if (!pending) return { hotkeyFailures: lastHotkeyFailures, restored: [] };
  pendingDeletes.delete(pending.token);
  clearTimeout(pending.timer);
  const dir = path.join(trashRoot(), pending.token);
  const restored: { sound: Sound; index: number }[] = [];
  for (const item of [...pending.items].sort((a, b) => a.index - b.index)) {
    if (item.stored) {
      await fsp.rename(path.join(dir, item.stored), path.join(soundsDir(), item.stored)).catch(() => undefined);
    }
    const index = Math.min(Math.max(0, item.index), library.sounds.length);
    library.sounds.splice(index, 0, item.sound);
    restored.push({ sound: item.sound, index });
  }
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  return {
    hotkeyFailures: await persist(restored.some((entry) => entry.sound.hotkey)),
    restored,
  };
}

/** Move a pending delete to the OS Recycle Bin once the undo window has passed. */
async function finalizeDelete(token: string): Promise<void> {
  const pending = pendingDeletes.get(token);
  if (!pending) return;
  pendingDeletes.delete(token);
  clearTimeout(pending.timer);
  const dir = path.join(trashRoot(), token);
  for (const item of pending.items) {
    if (!item.stored) continue;
    const file = path.join(dir, item.stored);
    try {
      await shell.trashItem(file);
    } catch {
      await fsp.unlink(file).catch(() => undefined);
    }
  }
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

/** Leftovers from a crash or a quit during an undo window still end up in the Recycle Bin. */
async function purgeTrash(): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await fsp.readdir(trashRoot());
  } catch {
    return;
  }
  for (const entry of entries) {
    const dir = path.join(trashRoot(), entry);
    let files: string[] = [];
    try {
      files = await fsp.readdir(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        await shell.trashItem(path.join(dir, file));
      } catch {
        await fsp.unlink(path.join(dir, file)).catch(() => undefined);
      }
    }
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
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
  const settings = library.settings;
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
    `Sounds: ${library.sounds.length} | Scenes: ${library.scenes.length} | Missing files: ${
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
  ipcMain.handle('library:get', () => library);

  // The deck lives in this process: the window only asks for its state and hands
  // over the images it draws. Every handler stays harmless while it is off.
  const deckSnapshot = (): DeckSnapshot =>
    deck?.snapshot() ?? {
      enabled: false,
      status: 'off',
      message: 'The deck is off.',
      device: null,
      model: null,
      pages: [{ name: 'Page 1', keys: Array.from({ length: 36 }, () => '') }],
      page: 0,
      folders: [],
      openFolder: '',
      slots: Array.from({ length: 36 }, () => ''),
      soundKeys: navPlan({ displays: 6, side: 3 }).soundKeys,
      nav: navPlan({ displays: 6, side: 3 }).keys,
      side: ['', '', ''],
      encoders: ['', '', ''],
      selected: 0,
      repeatMs: 150,
      undo: null,
      redo: null,
      last: null,
    };
  ipcMain.handle('deck:get', () => deckSnapshot());
  ipcMain.handle('deck:setEnabled', (_event, enabled: unknown) => {
    if (!deck) return deckSnapshot();
    return deck.setEnabled(enabled === true);
  });
  ipcMain.handle('deck:setControl', (_event, payload: unknown) => {
    if (!deck) return deckSnapshot();
    const value = (payload ?? {}) as { kind?: unknown; index?: unknown; soundId?: unknown };
    if (value.kind !== 'key' && value.kind !== 'side' && value.kind !== 'encoder') return deckSnapshot();
    const soundId = typeof value.soundId === 'string' ? value.soundId : '';
    return deck.setControl(value.kind, Number(value.index), soundId);
  });
  // Undo and redo of the changes a user regrets: a deleted page or folder, a
  // cleared key, a renamed page, a board brought over. The list lives in the
  // main process, so the window only asks for the board it gets back.
  ipcMain.handle('deck:undo', () => (deck ? deck.undo() : deckSnapshot()));
  ipcMain.handle('deck:redo', () => (deck ? deck.redo() : deckSnapshot()));
  ipcMain.handle('deck:select', (_event, slot: unknown) => {
    if (!deck) return deckSnapshot();
    return deck.selectSlot(Number(slot));
  });
  // The pages of the board: the window turns them, picks one, adds one, removes
  // one or renames the one it shows. The deck itself turns them from its side keys.
  ipcMain.handle('deck:page', (_event, payload: unknown) => {
    if (!deck) return deckSnapshot();
    const value = (payload ?? {}) as {
      type?: unknown;
      index?: unknown;
      delta?: unknown;
      name?: unknown;
      job?: unknown;
    };
    const type = value.type;
    if (
      type !== 'select' &&
      type !== 'turn' &&
      type !== 'add' &&
      type !== 'remove' &&
      type !== 'rename' &&
      type !== 'nav'
    ) {
      return deckSnapshot();
    }
    const change: DeckPageChange =
      type === 'nav'
        ? { type, job: value.job === 'prev' || value.job === 'next' ? value.job : 'back' }
        : type === 'turn'
          ? { type, delta: Number(value.delta ?? 1) }
          : type === 'rename'
            ? { type, index: Number(value.index), name: String(value.name ?? '') }
            : type === 'select' || type === 'remove'
              ? { type, index: Number(value.index) }
              : { type };
    return deck.changePage(change);
  });
  // Folders: make one, give it a name, put it on a key, open it, or delete it.
  // A deleted folder leaves its sounds in the library, where a key can hold them.
  ipcMain.handle('deck:folder', (_event, payload: unknown) => {
    if (!deck) return deckSnapshot();
    const value = (payload ?? {}) as { type?: unknown; id?: unknown; name?: unknown; slot?: unknown };
    const type = value.type;
    if (type !== 'add' && type !== 'rename' && type !== 'remove' && type !== 'open' && type !== 'close' && type !== 'place') {
      return deckSnapshot();
    }
    const change: DeckFolderChange =
      type === 'add'
        ? { type, name: String(value.name ?? ''), slot: Number(value.slot) }
        : type === 'rename'
          ? { type, id: String(value.id ?? ''), name: String(value.name ?? '') }
          : type === 'place'
            ? { type, id: String(value.id ?? ''), slot: Number(value.slot) }
            : type === 'close'
              ? { type }
              : { type, id: String(value.id ?? '') };
    return deck.changeFolder(change);
  });
  // Bringing the soundboard of the Stream Dock app over: its clips, the names it
  // showed, and the pages its keys were on. The vendor folder is only read.
  let boardImportBusy = false;
  ipcMain.handle('deck:import', async () => {
    if (boardImportBusy) return { ok: false, message: 'The Stream Dock board is already being brought over.', sounds: 0, pages: 0, missing: [] };
    boardImportBusy = true;
    try {
      // A user with the vendor data somewhere else (a copy on another drive) can
      // point Sidetone at that folder; normally it is the app's own folder.
      const board = readStreamDockBoard(process.env.SIDETONE_STREAMDOCK_DIR || undefined);
      if (!board.ok) {
        log(`[deck] no Stream Dock board: ${board.reason}`);
        return { ok: false, message: board.reason, sounds: 0, pages: 0, missing: [] };
      }
      const ids = new Map<string, string>();
      const created: Sound[] = [];
      ensureDirs();
      for (const entry of board.sounds) {
        let data: Buffer;
        try {
          data = await fsp.readFile(entry.path);
        } catch {
          continue;
        }
        const stored = await storeBuffer(path.basename(entry.path), data);
        const sound = stored.sound ?? stored.duplicate;
        if (!sound) continue;
        if (stored.sound) {
          // The name and the colour the vendor key had, so the board looks the same.
          stored.sound.name = entry.label;
          if (entry.color) stored.sound.color = entry.color;
          stored.sound.emoji = '🔊';
          library.sounds.push(stored.sound);
          created.push(stored.sound);
        }
        ids.set(entry.id, sound.id);
      }
      if (created.length) await persist(false);
      const pages = board.pages.map((page) => ({
        name: page.name,
        keys: page.keys.map((id) => ids.get(id) ?? ''),
      }));
      deck?.setPages(pages);
      // One message for the whole board: fifty pads do not need fifty toasts.
      if (created.length) win?.webContents.send('sounds:imported', created);
      log(
        `[deck] brought over ${created.length} sound${created.length === 1 ? '' : 's'} ` +
          `and ${pages.length} page${pages.length === 1 ? '' : 's'} from ${board.profile}`,
      );
      return {
        ok: true,
        message: `${created.length} sounds and ${pages.length} pages came over.`,
        sounds: created.length,
        pages: pages.length,
        missing: board.missing.map((entry) => entry.label),
      };
    } catch (error) {
      log(`[deck] board import failed: ${(error as Error).message}`);
      return { ok: false, message: `The board could not be read: ${(error as Error).message}`, sounds: 0, pages: 0, missing: [] };
    } finally {
      boardImportBusy = false;
    }
  });
  if (process.env.SIDETONE_DECK_INJECT === '1') {
    // A live check on real hardware cannot always press the deck. This feeds a
    // report through the same decoder, and it exists only when the variable is
    // set, so a normal run has no such channel.
    ipcMain.handle('deck:inject', (_event, payload: unknown) => {
      if (!deck || !Array.isArray(payload)) return false;
      deck.receive(Buffer.from(payload.map((byte) => Number(byte) & 0xff)));
      return true;
    });
  }
  // The deck report is the one file a user can send back when a deck is not
  // recognised: the HID devices, the model that was chosen and the first
  // reports in hex. It goes to the clipboard, like the app diagnostics.
  ipcMain.handle('deck:report', () => {
    if (!deck) return '';
    const text = deck.report();
    clipboard.writeText(text);
    log('[deck] report copied');
    return text;
  });
  ipcMain.handle('deck:images', (_event, payload: unknown) => {
    if (!deck || !Array.isArray(payload)) return;
    for (const entry of payload) {
      const value = (entry ?? {}) as { slot?: unknown; data?: unknown };
      if (typeof value.data !== 'string') continue;
      deck.pushImage(Number(value.slot), value.data);
    }
  });
  ipcMain.handle('library:hotkeyFailures', () => lastHotkeyFailures);
  ipcMain.handle('env:fuse', () => linuxFuseReport());

  // VB-CABLE is the one driver the app needs on Windows. Only the user starts it,
  // and the vendor's own signed setup does the install. See electron/vb-cable.ts.
  let cableInstallBusy = false;
  ipcMain.handle('cable:install', async (event) => {
    if (!isWindows) {
      return { ok: false, message: 'VB-CABLE is for Windows. On Linux Sidetone makes its own sink.' };
    }
    if (cableInstallBusy) return { ok: false, message: 'VB-CABLE is already being installed.' };
    cableInstallBusy = true;
    log('[cable] install requested');
    try {
      const result = await installVbCable(path.join(app.getPath('userData'), 'vb-cable'), (state) => {
        // The result line below carries the failure message, so log each message once.
        if (state.status !== 'error') log(`[cable] ${state.status}: ${state.message}`);
        if (!event.sender.isDestroyed()) event.sender.send('cable:state', state);
      });
      // Every run ends here, so the log always says how it ended, not just that it started.
      log(result.ok ? '[cable] setup finished' : `[cable] stopped: ${result.message}`);
      return result;
    } finally {
      cableInstallBusy = false;
    }
  });

  // On Linux the cable is a sink the app makes itself, so the same button retries
  // that instead of installing a driver.
  ipcMain.handle('cable:createSink', async () => {
    if (isWindows) return { ok: false, message: 'This button makes the Linux sink. Windows uses VB-CABLE.' };
    const error = await ensureLinuxSink();
    if (!error) return { ok: true, message: 'The Soundboard sink is ready.' };
    return { ok: false, message: `The Soundboard sink could not be created: ${error.slice(0, 200)}` };
  });
  ipcMain.handle('library:refresh', async () => {
    const added = await scanSoundsFolder();
    return { added, missing: missingSoundIds() };
  });

  // The renderer never sends the whole library: it patches one sound, the settings or the
  // scene list at a time, so additions made here (watcher, imports, links) can never be
  // overwritten by a stale snapshot.
  ipcMain.handle('library:patchSound', async (_event, incoming: unknown) => {
    const sound = normalizeSound((incoming ?? {}) as Partial<Sound>);
    const index = library.sounds.findIndex((entry) => entry.id === sound.id);
    if (index < 0) return { hotkeyFailures: lastHotkeyFailures };
    const previous = library.sounds[index];
    library.sounds[index] = sound;
    return { hotkeyFailures: await persist(previous.hotkey !== sound.hotkey) };
  });

  ipcMain.handle('library:patchSettings', async (_event, incoming: unknown) => {
    const next = normalizeSettings((incoming ?? {}) as Partial<Settings>);
    const panicChanged = next.panicHotkey !== library.settings.panicHotkey;
    const showChanged = next.showHotkey !== library.settings.showHotkey;
    const recordChanged = next.recordHotkey !== library.settings.recordHotkey;
    const loginChanged = next.openAtLogin !== library.settings.openAtLogin;
    library.settings = next;
    if (loginChanged) applyLoginItem();
    updateTrayMenu();
    return { hotkeyFailures: await persist(panicChanged || showChanged || recordChanged) };
  });

  ipcMain.handle('library:setScenes', async (_event, incoming: unknown) => {
    library.scenes = Array.isArray(incoming)
      ? incoming.filter((scene): scene is string => typeof scene === 'string')
      : [];
    return { hotkeyFailures: await persist(false) };
  });

  ipcMain.handle('library:export', async (_event, payload: unknown) => {
    if (!win) return null;
    const requested = (payload as { ids?: unknown } | undefined)?.ids;
    const selectedIds = Array.isArray(requested)
      ? new Set(requested.filter((id): id is string => typeof id === 'string'))
      : null;
    if (selectedIds && !selectedIds.size) throw new Error('Select at least one sound to export.');
    const selected = selectedIds !== null;
    const exportSounds = selectedIds
      ? library.sounds.filter((sound) => selectedIds.has(sound.id))
      : library.sounds;
    if (selected && !exportSounds.length) throw new Error('Those sounds are no longer in the library.');

    const stamp = new Date().toISOString().slice(0, 10);
    const picked = await dialog.showSaveDialog(win, {
      title: selected ? 'Export selected sounds' : 'Export Sidetone library',
      defaultPath: path.join(
        app.getPath('documents'),
        selected ? `Sidetone selection ${stamp}.sbpack` : `Sidetone library ${stamp}.sbpack`,
      ),
      filters: [{ name: 'Sidetone library', extensions: ['sbpack'] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const filePath = /\.sbpack$/i.test(picked.filePath) ? picked.filePath : `${picked.filePath}.sbpack`;

    const audio = new Map<string, Buffer>();
    const sounds: PackSound[] = [];
    let missing = 0;
    for (const sound of exportSounds) {
      if (!sound.file) {
        missing += 1;
        continue;
      }
      const name = path.basename(sound.file);
      try {
        audio.set(name, await fsp.readFile(path.join(soundsDir(), name)));
      } catch {
        missing += 1;
        continue;
      }
      sounds.push(packSoundFrom(sound));
    }

    const usedScenes = new Set(exportSounds.map((sound) => sound.scene).filter(Boolean));
    const manifest: PackManifest = {
      format: PACK_FORMAT,
      version: PACK_VERSION,
      app: 'Sidetone',
      exportedAt: new Date().toISOString(),
      collections: selected ? library.scenes.filter((scene) => usedScenes.has(scene)) : library.scenes,
      sounds,
    };
    await fsp.writeFile(filePath, createPack(manifest, audio));
    log(`[pack] exported ${sounds.length} ${selected ? 'selected ' : ''}sounds (${missing} files missing) to ${filePath}`);
    return { path: filePath, count: sounds.length, missing };
  });

  ipcMain.handle('library:inspectPack', async () => {
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: 'Import a soundboard library',
      filters: [{ name: 'Sidetone library', extensions: ['sbpack', 'zip'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const filePath = picked.filePaths[0];
    const stat = await fsp.stat(filePath);
    if (stat.size > MAX_PACK_BYTES) throw new Error('That library pack is larger than 600 MB.');
    const { manifest } = parsePack(await fsp.readFile(filePath));
    return {
      path: filePath,
      name: path.basename(filePath),
      exportedAt: manifest.exportedAt,
      soundCount: manifest.sounds.length,
      collections: manifest.collections,
      bytes: stat.size,
    };
  });

  ipcMain.handle('library:importPack', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { path?: unknown; target?: { mode?: unknown; collection?: unknown } };
    const filePath = typeof value.path === 'string' ? value.path : '';
    if (!filePath) throw new Error('Choose a library pack to import.');
    const stat = await fsp.stat(filePath).catch(() => null);
    if (!stat || stat.size > MAX_PACK_BYTES) throw new Error('That library pack could not be read.');
    const { manifest, audio } = parsePack(await fsp.readFile(filePath));

    const mode = value.target?.mode === 'keep' || value.target?.mode === 'collection' ? value.target.mode : 'main';
    let collection = '';
    if (mode === 'collection') {
      const requested = typeof value.target?.collection === 'string' ? value.target.collection.trim().slice(0, 24) : '';
      if (!requested) throw new Error('Type a collection name for the imported sounds.');
      if (!cleanCollectionName(requested)) throw new Error('That collection name is reserved.');
      collection = requested;
    }

    // Collection names are matched without regard to case, so importing "Funny"
    // into a library that already has "funny" merges the two instead of making
    // two tabs that look identical.
    const sceneAliases = new Map(library.scenes.map((scene) => [scene.toLowerCase(), scene]));
    const newScenes: string[] = [];
    const ensureScene = (raw: unknown): string => {
      const name = cleanCollectionName(raw);
      if (!name) return '';
      const key = name.toLowerCase();
      const existing = sceneAliases.get(key);
      if (existing !== undefined) return existing;
      sceneAliases.set(key, name);
      newScenes.push(name);
      return name;
    };
    const targetScene = mode === 'collection' ? ensureScene(collection) : '';

    let order = library.sounds.reduce((max, sound) => Math.max(max, sound.order ?? 0), -1) + 1;
    const created: Sound[] = [];
    let skipped = 0;
    for (const entry of manifest.sounds) {
      const data = audio.get(entry.file);
      if (!data) {
        skipped += 1;
        continue;
      }
      const scene = mode === 'keep' ? ensureScene(entry.collection) : targetScene;
      const stored = await storeBuffer(entry.file, data);
      if (!stored.sound) {
        skipped += 1;
        continue;
      }
      const sound = normalizeSound({
        id: stored.sound.id,
        file: stored.sound.file,
        name: entry.name,
        emoji: entry.emoji,
        color: entry.color,
        volume: entry.volume,
        output: entry.output,
        playback: entry.playback,
        toggle: entry.toggle,
        scene,
        hotkey: '',
        trimStart: entry.trimStart,
        trimEnd: entry.trimEnd,
        loop: entry.loop,
        favorite: entry.favorite,
        createdAt: entry.createdAt,
        order,
        duration: entry.duration,
        plays: 0,
        speed: entry.speed,
        normalize: entry.normalize,
        fadeIn: entry.fadeIn,
        fadeOut: entry.fadeOut,
        lufs: entry.lufs,
        peak: entry.peak,
      });
      order += 1;
      created.push(sound);
      library.sounds.push(sound);
    }

    const collections: string[] = [];
    if (created.length && mode === 'keep') {
      // A complete pack also carries collections that happen to be empty. Keep
      // that structure, but only when the import actually added something.
      for (const name of manifest.collections) ensureScene(name);
    }
    if (created.length) {
      for (const name of newScenes) {
        if (library.scenes.some((scene) => scene.toLowerCase() === name.toLowerCase())) continue;
        library.scenes.push(name);
        collections.push(name);
      }
    }
    if (created.length) await persist(false);
    const destination = mode === 'keep' ? 'their pack collections' : collection || 'the main list';
    log(`[pack] imported ${created.length} sounds into ${destination} (${skipped} skipped, ${collections.length} new collections)`);
    return { created, skipped, collections };
  });

  ipcMain.handle('profile:export', async () => {
    if (!win) return null;
    const stamp = new Date().toISOString().slice(0, 10);
    const picked = await dialog.showSaveDialog(win, {
      title: 'Back up soundboard profile',
      defaultPath: path.join(app.getPath('documents'), `Sidetone profile ${stamp}.${PROFILE_EXTENSION}`),
      filters: [{ name: 'Sidetone profile', extensions: [PROFILE_EXTENSION] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const filePath = new RegExp(`\\.${PROFILE_EXTENSION}$`, 'i').test(picked.filePath)
      ? picked.filePath
      : `${picked.filePath}.${PROFILE_EXTENSION}`;

    const bundle = await bundleCurrentProfile();
    await fsp.writeFile(filePath, createProfile(bundle.manifest, bundle.audio));
    log(
      `[profile] backed up ${bundle.manifest.sounds.length} sounds and all settings (${bundle.missing} files missing) to ${filePath}`,
    );
    return { path: filePath, count: bundle.manifest.sounds.length, missing: bundle.missing };
  });

  ipcMain.handle('profile:inspect', async () => {
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: 'Restore a soundboard profile',
      filters: [{ name: 'Sidetone profile', extensions: [PROFILE_EXTENSION] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const filePath = picked.filePaths[0];
    const stat = await fsp.stat(filePath).catch(() => null);
    if (!stat || stat.size > MAX_PROFILE_BYTES) throw new Error('That profile could not be read.');
    const parsed = parseProfile(await fsp.readFile(filePath));
    const settings = normalizeSettings(parsed.manifest.settings as Partial<Settings>);
    return {
      path: filePath,
      name: path.basename(filePath),
      exportedAt: parsed.manifest.exportedAt,
      bytes: stat.size,
      soundCount: parsed.manifest.sounds.length,
      audioCount: parsed.audio.size,
      favoriteCount: parsed.manifest.sounds.filter((sound) => sound.favorite).length,
      hotkeyCount: parsed.manifest.sounds.filter((sound) => sound.hotkey).length,
      collections: parsed.manifest.collections,
      missingAudio: parsed.missingAudio,
      hotkeyConflicts: parsed.hotkeyConflicts,
      settings,
      currentSounds: library.sounds.length,
      currentCollections: library.scenes.length,
    };
  });

  async function listRestoreBackups() {
    const root = backupsDir();
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return [];
    }
    const backups: {
      path: string;
      name: string;
      createdAt: string;
      soundCount: number;
      audioCount: number;
      collections: string[];
      bytes: number;
      missingAudio: string[];
    }[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('restore-')) continue;
      const dir = path.join(root, entry.name);
      let backupLibrary: Library;
      try {
        backupLibrary = normalizeLibrary(JSON.parse(await fsp.readFile(path.join(dir, 'library.json'), 'utf8')));
      } catch {
        continue;
      }
      const audioNames = new Set<string>();
      let bytes = 0;
      try {
        bytes += (await fsp.stat(path.join(dir, 'library.json'))).size;
      } catch {
        /* ignore */
      }
      try {
        for (const file of await fsp.readdir(path.join(dir, 'sounds'), { withFileTypes: true })) {
          if (!file.isFile() || !AUDIO_EXT.has(path.extname(file.name).toLowerCase())) continue;
          audioNames.add(file.name);
          try {
            bytes += (await fsp.stat(path.join(dir, 'sounds', file.name))).size;
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* older backups may have no sounds folder */
      }
      const missingAudio = backupLibrary.sounds
        .filter((sound) => {
          const name = path.basename(sound.file);
          if (!name) return true;
          return !audioNames.has(name);
        })
        .map((sound) => sound.name);
      const stat = await fsp.stat(dir).catch(() => null);
      const created = stat?.birthtime && stat.birthtime.getTime() > 0 ? stat.birthtime : stat?.mtime ?? new Date();
      backups.push({
        path: dir,
        name: entry.name,
        createdAt: created.toISOString(),
        soundCount: backupLibrary.sounds.length,
        audioCount: audioNames.size,
        collections: [...backupLibrary.scenes],
        bytes,
        missingAudio,
      });
    }
    backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return backups;
  }

  async function restoreProfileFromPath(filePath: string) {
    const stat = await fsp.stat(filePath).catch(() => null);
    if (!stat || stat.size > MAX_PROFILE_BYTES) throw new Error('That profile could not be read.');
    const parsed = parseProfile(await fsp.readFile(filePath));
    return restoreParsedProfile(parsed, filePath);
  }

  async function restoreBackupFromDir(dir: string) {
    const root = path.resolve(backupsDir());
    const target = path.resolve(dir);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      throw new Error('That backup is outside the Sidetone backups folder.');
    }
    let backupLibrary: Library;
    try {
      backupLibrary = normalizeLibrary(JSON.parse(await fsp.readFile(path.join(target, 'library.json'), 'utf8')));
    } catch {
      throw new Error('That backup is damaged and cannot be restored.');
    }
    const audio = new Map<string, Buffer>();
    const sounds: ProfileSound[] = [];
    for (const sound of backupLibrary.sounds) {
      const base = path.basename(sound.file);
      if (!base) continue;
      const data = await fsp.readFile(path.join(target, 'sounds', base)).catch(() => undefined);
      if (data) audio.set(base, data);
      sounds.push(profileSoundFrom(sound));
    }
    const manifest: ProfileManifest = {
      format: PROFILE_FORMAT,
      version: PROFILE_VERSION,
      app: 'Sidetone',
      exportedAt: new Date().toISOString(),
      settings: backupLibrary.settings as unknown as Record<string, unknown>,
      collections: [...backupLibrary.scenes],
      sounds,
    };
    return restoreParsedProfile(
      { manifest, audio, missingAudio: [], hotkeyConflicts: [] },
      `backup ${path.basename(target)}`,
    );
  }

  async function restoreParsedProfile(parsed: ParsedProfile, source: string) {
    const previous = library;
    const previousFiles = new Set(previous.sounds.map((sound) => path.basename(sound.file)).filter(Boolean));
    const normalizedSettings = normalizeSettings(parsed.manifest.settings as Partial<Settings>);
    const deduped = dedupeGlobalHotkeys(normalizedSettings);
    const settings: Settings = {
      ...normalizedSettings,
      panicHotkey: deduped.panicHotkey,
      showHotkey: deduped.showHotkey,
      recordHotkey: deduped.recordHotkey,
    };
    let hotkeysCleared = deduped.cleared;
    const sceneNames = uniqueCollections([
      ...parsed.manifest.collections,
      ...parsed.manifest.sounds.map((sound) => sound.collection),
    ]);
    const sceneMap = new Map(sceneNames.map((scene) => [scene.toLowerCase(), scene]));

    const backupDir = path.join(backupsDir(), `restore-${backupStamp()}`);
    try {
      await fsp.mkdir(backupDir, { recursive: true });
      await fsp.writeFile(path.join(backupDir, 'library.json'), JSON.stringify(previous, null, 2), 'utf8');
    } catch (err) {
      throw new Error(`Could not save a safety backup before restoring: ${(err as Error).message}`);
    }

    const sounds: Sound[] = [];
    const stagedFiles: string[] = [];
    let skipped = 0;
    const usedHotkeys = new Set(globalHotkeyKeys(settings));
    try {
      for (const entry of parsed.manifest.sounds) {
        const data = parsed.audio.get(entry.file);
        if (!data) {
          skipped += 1;
          continue;
        }
        const stored = await storeBuffer(entry.file, data, true);
        if (!stored.sound) {
          skipped += 1;
          continue;
        }
        stagedFiles.push(stored.sound.file);
        let hotkey = entry.hotkey.trim();
        const hotkeyKey = hotkey.toLowerCase();
        if (hotkeyKey && usedHotkeys.has(hotkeyKey)) {
          hotkey = '';
          hotkeysCleared += 1;
        } else if (hotkeyKey) {
          usedHotkeys.add(hotkeyKey);
        }
        const scene = sceneMap.get(entry.collection.toLowerCase()) ?? '';
        sounds.push(
          normalizeSound({
            ...entry,
            id: entry.id,
            file: stored.sound.file,
            scene,
            hotkey,
            order: entry.order,
            plays: entry.plays,
          }),
        );
      }

      library = {
        version: 1,
        sounds,
        scenes: sceneNames,
        settings,
      };
      await persist(true);
    } catch (err) {
      library = previous;
      for (const file of stagedFiles) {
        soundHashes.delete(file);
        await fsp.rm(path.join(soundsDir(), path.basename(file)), { force: true }).catch(() => undefined);
      }
      throw err;
    }

    applyLoginItem();
    updateTrayMenu();
    if (parsed.manifest.deck) deck?.setProfile(parsed.manifest.deck);

    // Files from the replaced library would otherwise be picked up again by the
    // startup folder scan. Put them with the safety copy instead of deleting them.
    const newFiles = new Set(library.sounds.map((sound) => path.basename(sound.file)).filter(Boolean));
    let movedOld = 0;
    for (const name of previousFiles) {
      if (!name || newFiles.has(name)) continue;
      try {
        await fsp.mkdir(path.join(backupDir, 'sounds'), { recursive: true });
        await fsp.rename(path.join(soundsDir(), name), path.join(backupDir, 'sounds', name));
        soundHashes.delete(name);
        movedOld += 1;
      } catch (err) {
        log(`[profile] could not move old sound ${name} into the backup: ${(err as Error).message}`);
      }
    }

    log(
      `[restore] restored ${library.sounds.length} sounds, ${library.scenes.length} collections and all settings from ${source} (${skipped} skipped, ${hotkeysCleared} hotkeys cleared, ${movedOld} old files backed up)`,
    );
    return {
      library,
      hotkeyFailures: lastHotkeyFailures,
      restored: library.sounds.length,
      skipped,
      collections: library.scenes.length,
      hotkeysCleared,
      backupPath: backupDir,
    };
  }

  ipcMain.handle('profile:restore', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { path?: unknown };
    const filePath = typeof value.path === 'string' ? value.path : '';
    if (!filePath) throw new Error('Choose a profile to restore.');
    return restoreProfileFromPath(filePath);
  });

  ipcMain.handle('backup:list', () => listRestoreBackups());

  ipcMain.handle('backup:restore', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { path?: unknown };
    const dir = typeof value.path === 'string' ? value.path : '';
    if (!dir) throw new Error('Choose a backup to restore.');
    return restoreBackupFromDir(dir);
  });

  ipcMain.handle('backup:openFolder', async () => {
    await fsp.mkdir(backupsDir(), { recursive: true });
    await shell.openPath(backupsDir());
  });

  ipcMain.handle('sounds:import', async () => {
    if (!win) return { created: [], skipped: 0 };
    const result = await dialog.showOpenDialog(win, {
      title: 'Add sounds',
      buttonLabel: 'Add to soundboard',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Audio', extensions: AUDIO_EXT_LIST },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled) return { created: [], skipped: 0 };
    const created: Sound[] = [];
    let skipped = 0;
    for (const filePath of result.filePaths) {
      try {
        const stored = await storeBuffer(path.basename(filePath), await fsp.readFile(filePath));
        if (stored.sound) created.push(stored.sound);
        else if (stored.duplicate) skipped += 1;
      } catch (err) {
        log(`[import] ${filePath}: ${(err as Error).message}`);
      }
    }
    library.sounds.push(...created);
    await persist(false);
    return { created, skipped };
  });

  ipcMain.handle('window:show', () => {
    showWindow();
  });

  ipcMain.handle('sounds:saveRecording', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { name?: unknown; scene?: unknown; extension?: unknown; data?: unknown };
    const data = value.data instanceof Uint8Array ? Buffer.from(value.data) : Buffer.alloc(0);
    if (!data.length) throw new Error('The recording is empty.');
    const extension = value.extension === 'ogg' ? 'ogg' : 'webm';
    const name =
      typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 80) : 'Recording';
    const scene = cleanCollectionName(value.scene);
    const stored = await storeBuffer(`${slug(name)}.${extension}`, data, true);
    if (!stored.sound) throw new Error('That recording is not a supported audio format.');
    stored.sound.name = name;
    stored.sound.scene = scene;
    stored.sound.order = library.sounds.reduce((max, sound) => Math.max(max, sound.order ?? 0), -1) + 1;
    library.sounds.push(stored.sound);
    if (scene && !library.scenes.some((entry) => entry.toLowerCase() === scene.toLowerCase())) {
      library.scenes.push(scene);
    }
    await persist(false);
    return stored.sound;
  });

  ipcMain.handle('sounds:importBuffers', async (_event, items: { name: string; data: Uint8Array }[]) => {
    const created: Sound[] = [];
    let skipped = 0;
    for (const item of items ?? []) {
      try {
        const stored = await storeBuffer(item.name, Buffer.from(item.data));
        if (stored.sound) created.push(stored.sound);
        else if (stored.duplicate) skipped += 1;
      } catch (err) {
        log(`[import-buffer] ${item.name}: ${(err as Error).message}`);
      }
    }
    library.sounds.push(...created);
    await persist(false);
    return { created, skipped };
  });

  ipcMain.handle('sounds:read', async (_event, file: string) => {
    const safe = path.basename(String(file));
    return fsp.readFile(path.join(soundsDir(), safe));
  });

  // Cover art lives beside the library; the window gets it as a data URL.
  ipcMain.handle('sounds:cover', async (_event, file: unknown) => {
    const name = path.basename(String(file ?? ''));
    if (!/^[a-z0-9][a-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/i.test(name)) return '';
    try {
      const ext = path.extname(name).toLowerCase();
      const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const data = await fsp.readFile(path.join(coversDir(), name));
      return `data:${type};base64,${data.toString('base64')}`;
    } catch {
      return '';
    }
  });

  ipcMain.handle('sounds:relink', async (_event, id: unknown) => {
    const sound = library.sounds.find((entry) => entry.id === String(id));
    if (!sound) throw new Error('That sound no longer exists.');
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      title: `Locate the audio for "${sound.name}"`,
      buttonLabel: 'Use this file',
      properties: ['openFile'],
      filters: [
        { name: 'Audio', extensions: AUDIO_EXT_LIST },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const data = await fsp.readFile(result.filePaths[0]);
    const stored = await storeBuffer(path.basename(result.filePaths[0]), data, true);
    if (!stored.sound) throw new Error('Pick a supported audio file.');
    sound.file = stored.sound.file;
    sound.duration = 0;
    await persist(false);
    return sound;
  });

  ipcMain.handle('library:deleteSound', async (_event, id: unknown) => deleteSoundsById([String(id)]));

  ipcMain.handle('library:deleteSounds', async (_event, ids: unknown) =>
    deleteSoundsById(Array.isArray(ids) ? ids.map((id) => String(id)) : []),
  );

  ipcMain.handle('library:undoDelete', async (_event, token: unknown) => undoDeleteById(String(token)));

  // Last-chance save on window close: sendSync because the renderer is unloading.
  ipcMain.on('library:flushSync', (event, payload: unknown) => {
    try {
      const value = (payload ?? {}) as {
        sounds?: unknown;
        deletedIds?: unknown;
        settings?: unknown;
        scenes?: unknown;
      };
      if (Array.isArray(value.deletedIds)) {
        const ids = new Set(value.deletedIds.map((id) => String(id)));
        for (const sound of library.sounds) {
          if (!ids.has(sound.id) || !sound.file) continue;
          try {
            // The app is closing and sendSync cannot await the Recycle Bin API.
            fs.unlinkSync(path.join(soundsDir(), path.basename(sound.file)));
          } catch {
            /* already gone */
          }
        }
        library.sounds = library.sounds.filter((sound) => !ids.has(sound.id));
      }
      if (Array.isArray(value.sounds)) {
        for (const raw of value.sounds) {
          const sound = normalizeSound((raw ?? {}) as Partial<Sound>);
          const index = library.sounds.findIndex((entry) => entry.id === sound.id);
          if (index >= 0) library.sounds[index] = sound;
        }
      }
      if (value.settings && typeof value.settings === 'object') {
        library.settings = normalizeSettings(value.settings as Partial<Settings>);
      }
      if (Array.isArray(value.scenes)) {
        library.scenes = value.scenes.filter((scene): scene is string => typeof scene === 'string');
      }
      writeLibrarySync();
      event.returnValue = true;
    } catch (err) {
      log(`[flush] ${(err as Error).message}`);
      event.returnValue = false;
    }
  });

  ipcMain.handle('sounds:openFolder', async () => {
    ensureDirs();
    await shell.openPath(soundsDir());
  });

  ipcMain.handle('diag:copy', (_event, devices: unknown) => {
    clipboard.writeText(diagnosticsReport(devices));
    log('[diagnostics] report copied');
  });

  ipcMain.handle('diag:openLog', async () => {
    if (fs.existsSync(logPath())) {
      shell.showItemInFolder(logPath());
      return;
    }
    ensureDirs();
    await shell.openPath(app.getPath('userData'));
  });

  // The GPL lets users find the source from the program, so Settings has a link.
  ipcMain.handle('app:openSource', async () => {
    await shell.openExternal('https://github.com/Dolfijn004/soundboard');
  });

  // The VB-CABLE licence asks the app to name the vendor's page.
  ipcMain.handle('app:openCableSite', async () => {
    await shell.openExternal('https://vb-cable.com/');
  });

  ipcMain.handle('tts:voices', async (_event, force?: unknown) => {
    // Opening the panel warms the host, so even the first line skips PowerShell startup.
    void ensureTtsHost().catch(() => undefined);
    return listTtsVoices(force === true);
  });

  ipcMain.handle('tts:openSettings', async () => {
    // Windows Settings has no Linux counterpart; the panel shows the package name instead.
    if (!isWindows) return;
    await shell.openExternal('ms-settings:regionlanguage');
  });

  ipcMain.handle('tts:speak', async (_event, request: unknown) => {
    const value = (request ?? {}) as { text?: unknown; voice?: unknown; engine?: unknown; rate?: unknown };
    const text = typeof value.text === 'string' ? value.text.trim().slice(0, 800) : '';
    if (!text) throw new Error('There is no text to speak.');
    const voice = typeof value.voice === 'string' ? value.voice : '';
    const engine = value.engine === 'winrt' ? 'winrt' : value.engine === 'espeak' ? 'espeak' : 'sapi';
    const rate = Math.max(-10, Math.min(10, Math.round(num(value.rate, 0))));
    return synthesizeTts(text, voice, engine, rate);
  });

  // Saving a line reuses the same synthesizer and stores the WAV as a normal sound.
  ipcMain.handle('tts:save', async (_event, request: unknown) => {
    const value = (request ?? {}) as { text?: unknown; voice?: unknown; engine?: unknown; rate?: unknown };
    const text = typeof value.text === 'string' ? value.text.trim().slice(0, 800) : '';
    if (!text) throw new Error('There is no text to save.');
    const voice = typeof value.voice === 'string' ? value.voice : '';
    const engine = value.engine === 'winrt' ? 'winrt' : value.engine === 'espeak' ? 'espeak' : 'sapi';
    const rate = Math.max(-10, Math.min(10, Math.round(num(value.rate, 0))));
    const label = text.replace(/\s+/g, ' ').slice(0, 80);
    const wav = await synthesizeTts(text, voice, engine, rate);
    const stored = await storeBuffer(`${label}.wav`, Buffer.from(wav), true);
    if (!stored.sound) throw new Error('Could not save that voice line as audio.');
    stored.sound.name = label;
    library.sounds.push(stored.sound);
    await persist(false);
    return stored.sound;
  });

  ipcMain.handle('link:inspect', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Paste a full http(s) link.');
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await inspectLink(url);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('link:download', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown; format?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Paste a full http(s) link.');
    const format: LinkFormat = value.format === 'm4a' || value.format === 'wav' ? value.format : 'mp3';
    if (linkBusy) throw new Error('Another link is still downloading.');
    linkBusy = true;
    try {
      return await downloadFromLink(url, format);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('link:cancel', () => {
    if (!linkChild) return;
    linkCancelled = true;
    killLinkWorker();
    killTree(linkChild);
  });

  ipcMain.handle('link:update', async () => {
    if (linkBusy) throw new Error('Wait for the current download to finish.');
    return updateYtDlp();
  });

  ipcMain.handle('spotify:inspect', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    const link = parseSpotifyLink(url);
    if (!link) throw new Error('That is not a Spotify track, album or playlist link.');
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await inspectSpotify(link);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('spotify:search', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { track?: unknown };
    const track = sanitizeSpotifyTrack(value.track);
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await searchSpotifyTrack(track);
    } catch (err) {
      throw new Error(spotifyFailure(track, (err as Error).message));
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('spotify:download', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { track?: unknown; url?: unknown; coverFile?: unknown; format?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Pick a search result to download.');
    const track = sanitizeSpotifyTrack(value.track);
    const cover = typeof value.coverFile === 'string' ? value.coverFile : '';
    const format: LinkFormat = value.format === 'm4a' || value.format === 'wav' ? value.format : 'mp3';
    if (linkBusy) throw new Error('Another link is still downloading.');
    linkBusy = true;
    try {
      return await downloadFromLink(url, format, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        cover,
      });
    } catch (err) {
      throw new Error(spotifyFailure(track, (err as Error).message));
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

// Must match the installer's appId so Windows attributes the taskbar button,
// shortcut and startup entry to the installed app.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow();
  });

  app.whenReady().then(async () => {
    log(`[data] folder ${dataMove}`);
    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      const root = path.resolve(rendererRoot());
      const target = path.resolve(path.join(root, relative));
      if (!target.startsWith(root)) return new Response('Not found', { status: 404 });
      try {
        const body = await fsp.readFile(target);
        return new Response(new Uint8Array(body), {
          headers: { 'content-type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream' },
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    });

    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      const name = String(permission);
      callback(
        name === 'media' || name === 'audioCapture' || name === 'speaker-selection' || name === 'display-capture',
      );
    });
    session.defaultSession.setPermissionCheckHandler(() => true);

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

    ensureDirs();
    loadLibrary();
    applyLoginItem();
    lastHotkeyFailures = reconcileHotkeys();
    await scanSoundsFolder();
    await fsp
      .rm(path.join(app.getPath('temp'), 'soundboard-link'), { recursive: true, force: true })
      .catch(() => undefined);
    await fsp.rm(ttsDir(), { recursive: true, force: true }).catch(() => undefined);
    await purgeTrash();
    registerIpc();
    const updater = createUpdater({
      log,
      beforeInstall: () => {
        quitting = true;
      },
    });
    updaterStateReader = updater.getState;
    updater.registerIpc();
    await ensureLinuxSink();
    deck = createDeck({
      userData: app.getPath('userData'),
      appVersion: app.getVersion(),
      log,
      onState: (snapshot) => win?.webContents.send('deck:state', snapshot),
      onAction: (action) => win?.webContents.send('deck:action', action),
    });
    createWindow();
    createTray();
    updater.start();
    watchSoundsFolder();
    if (lastHotkeyFailures.length) log(`[hotkeys] unavailable: ${lastHotkeyFailures.join(', ')}`);

    app.on('activate', () => {
      showWindow();
    });
  });

  app.on('before-quit', () => {
    quitting = true;
    killChildren();
  });

  app.on('will-quit', () => {
    deck?.shutdown();
    deck = null;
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
