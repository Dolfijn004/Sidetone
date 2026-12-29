import { app, type BrowserWindow } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { normalizeLibrary, type NormalizeSettingsOptions } from './library-state.js';
import { defaultSettings, type Library, type Sound } from '../src/shared/helpers.js';
import type { DeckController } from './deck.js';

export const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.flac', '.m4a', '.aac', '.webm']);
export const AUDIO_EXT_LIST = [...AUDIO_EXT].map((ext) => ext.slice(1));
export const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const PALETTE = ['#7c5cff', '#22b8cf', '#f76707', '#e64980', '#20c997', '#fab005', '#4c6ef5', '#fa5252', '#7048e8', '#15aabf'];
const EMOJIS = ['🔊', '🎵', '😂', '💥', '🎺', '🥁', '👏', '🚨', '🐸', '🎉', '📣', '🤖'];

export const soundsDir = () => path.join(app.getPath('userData'), 'sounds');
export const coversDir = () => path.join(app.getPath('userData'), 'covers');
export const backupsDir = () => path.join(app.getPath('userData'), 'backups');
/** Automatic backups live in Documents, apart from the live data folder. */
export const autoBackupsDir = (): string => {
  try {
    const documents = app.getPath('documents');
    if (documents && path.isAbsolute(documents)) return path.join(documents, 'Sidetone Backups');
  } catch {
    /* no Documents folder is known */
  }
  // Never fall back to a relative path: keep the backups with the data folder.
  return path.join(app.getPath('userData'), 'backups', 'auto');
};
export const libraryPath = () => path.join(app.getPath('userData'), 'library.json');
export const backupPath = () => `${libraryPath()}.bak`;
export const logPath = () => path.join(app.getPath('userData'), 'sidetone.log');

export function log(message: string): void {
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

export function ensureDirs(): void {
  fs.mkdirSync(soundsDir(), { recursive: true });
  fs.mkdirSync(coversDir(), { recursive: true });
}

let library: Library = { version: 1, sounds: [], scenes: [], collectionColors: {}, tags: [], settings: defaultSettings() };
let libraryRevision = 0;
let deck: DeckController | null = null;
let win: BrowserWindow | null = null;
let lastHotkeyFailures: string[] = [];

export type StoreResult = { sound: Sound | null; duplicate: Sound | null };

/** Shared fields for the IPC groups that read and store library data. */
export type StoreIpcContext = {
  getLibrary(): Library;
  getWin(): BrowserWindow | null;
  persist(register?: boolean): Promise<string[]>;
  soundsDir(): string;
  storeBuffer(originalName: string, data: Buffer, allowDuplicate?: boolean): Promise<StoreResult>;
};

export const writing = new Set<string>();
export const soundHashes = new Map<string, string>();

export function getLibrary(): Library {
  return library;
}

export function getLibraryRevision(): number {
  return libraryRevision;
}

/** Mark a successful library replacement, so pending deletes reject old tokens. */
export function bumpLibraryRevision(): void {
  libraryRevision += 1;
}

/** Restore the old revision when a failed restore rolls the library back. */
export function setLibraryRevision(revision: number): void {
  libraryRevision = revision;
}

export function setLibrary(next: Library): void {
  library = next;
}

export function getDeck(): DeckController | null {
  return deck;
}

export function setDeck(next: DeckController | null): void {
  deck = next;
}

export function getWin(): BrowserWindow | null {
  return win;
}

export function setWin(next: BrowserWindow | null): void {
  win = next;
}

export function getLastHotkeyFailures(): string[] {
  return lastHotkeyFailures;
}

export function setLastHotkeyFailures(next: string[]): void {
  lastHotkeyFailures = next;
}

export function loadLibrary(options: NormalizeSettingsOptions = {}): void {
  for (const candidate of [libraryPath(), backupPath()]) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const parsedSettings =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as { settings?: unknown }).settings
          : undefined;
      const previousThemeId =
        parsedSettings && typeof parsedSettings === 'object' && !Array.isArray(parsedSettings)
          ? (parsedSettings as { themeId?: unknown }).themeId
          : undefined;
      library = normalizeLibrary(parsed, (message) => log(message), options);
      if (candidate !== libraryPath()) {
        log(`[library] recovered from ${path.basename(candidate)}`);
      } else if (
        !options.preserveThemeId &&
        previousThemeId !== undefined &&
        previousThemeId !== library.settings.themeId
      ) {
        // Save the fallback once so a disappeared custom theme stops logging on every start.
        // Safe mode preserves the theme id and never rewrites the profile on load.
        try {
          writeLibrarySync();
        } catch (err) {
          log(`[library] could not save the theme fallback: ${(err as Error).message}`);
        }
      }
      return;
    } catch {
      /* try the backup next */
    }
  }
  library = { version: 1, sounds: [], scenes: [], collectionColors: {}, tags: [], settings: defaultSettings() };
}

export function writeLibrarySync(): void {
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

export function missingSoundIds(): string[] {
  return library.sounds
    .filter((sound) => sound.file && !fileExists(path.join(soundsDir(), path.basename(sound.file))))
    .map((sound) => sound.id);
}

export function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'sound'
  );
}

export function prettyName(filename: string): string {
  const base = path.basename(filename, path.extname(filename)).replace(/[_-]+/g, ' ').trim();
  return base ? base.slice(0, 80) : 'Sound';
}

export function buildSound(id: string, name: string, file: string): Sound {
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
    tags: [],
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

export function fileExists(file: string): boolean {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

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

export async function storeBuffer(originalName: string, data: Buffer, allowDuplicate = false): Promise<StoreResult> {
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
