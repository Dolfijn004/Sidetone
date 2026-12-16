import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  createPack,
  MAX_PACK_BYTES,
  PACK_FORMAT,
  PACK_VERSION,
  parsePack,
  type PackManifest,
  type PackSound,
} from './library-pack.js';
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
import { normalizeLibrary, normalizeSettings, normalizeSound } from './library-state.js';
import { defaultSettings, type Library, type Settings, type Sound } from '../src/shared/helpers.js';
import type { DeckController, DeckFolderChange, DeckPageChange, DeckSnapshot } from './deck.js';
import { navPlan } from './deck-nav.js';
import { readStreamDockBoard } from './deck-import.js';
import { installVbCable } from './vb-cable.js';
import { isWindows } from './linux.js';
import { COVER_FILE_RE } from './sound-fields.js';

export const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.flac', '.m4a', '.aac', '.webm']);
export const AUDIO_EXT_LIST = [...AUDIO_EXT].map((ext) => ext.slice(1));
const PALETTE = ['#7c5cff', '#22b8cf', '#f76707', '#e64980', '#20c997', '#fab005', '#4c6ef5', '#fa5252', '#7048e8', '#15aabf'];
const EMOJIS = ['🔊', '🎵', '😂', '💥', '🎺', '🥁', '👏', '🚨', '🐸', '🎉', '📣', '🤖'];

export const soundsDir = () => path.join(app.getPath('userData'), 'sounds');
export const coversDir = () => path.join(app.getPath('userData'), 'covers');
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

export const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export let library: Library = { version: 1, sounds: [], scenes: [], settings: defaultSettings() };
export let deck: DeckController | null = null;
export let win: BrowserWindow | null = null;

export function setDeck(next: DeckController | null): void {
  deck = next;
}

export function setWin(next: BrowserWindow | null): void {
  win = next;
}

export function setLastHotkeyFailures(next: string[]): void {
  lastHotkeyFailures = next;
}

export const writing = new Set<string>();

export function ensureDirs(): void {
  fs.mkdirSync(soundsDir(), { recursive: true });
  fs.mkdirSync(coversDir(), { recursive: true });
}

export function loadLibrary(): void {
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

export let lastHotkeyFailures: string[] = [];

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

type StoreResult = { sound: Sound | null; duplicate: Sound | null };
type DeleteOutcome = { hotkeyFailures: string[]; token: string | null; count: number };
type PendingDelete = { token: string; items: { sound: Sound; stored: string; index: number }[]; timer: NodeJS.Timeout };

export const soundHashes = new Map<string, string>();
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
    ...(sound.artist ? { artist: sound.artist } : {}),
    ...(sound.album ? { album: sound.album } : {}),
    ...(sound.cover ? { cover: sound.cover } : {}),
  };
}

export function cleanCollectionName(value: unknown): string {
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

async function addCoverTo(covers: Map<string, Buffer>, cover: string | undefined): Promise<void> {
  if (!cover || covers.has(cover) || !COVER_FILE_RE.test(cover)) return;
  try {
    covers.set(cover, await fsp.readFile(path.join(coversDir(), cover)));
  } catch {
    /* a missing cover only leaves the art out of the bundle */
  }
}

/** Write the cover files from a pack or profile into the covers folder. */
async function adoptCovers(covers: Map<string, Buffer>): Promise<Set<string>> {
  const adopted = new Set<string>();
  if (!covers.size) return adopted;
  await fsp.mkdir(coversDir(), { recursive: true });
  for (const [name, data] of covers) {
    if (path.basename(name) !== name || !COVER_FILE_RE.test(name)) continue;
    try {
      await fsp.writeFile(path.join(coversDir(), name), data);
      adopted.add(name);
    } catch (err) {
      log(`[cover] could not store ${name}: ${(err as Error).message}`);
    }
  }
  return adopted;
}

/** Only keep a cover reference when its image is actually on disk. */
function availableCover(cover: string | undefined, adopted: Set<string>): string {
  if (!cover) return '';
  if (adopted.has(cover) || (COVER_FILE_RE.test(cover) && fileExists(path.join(coversDir(), cover)))) return cover;
  return '';
}

type ProfileBundle = { manifest: ProfileManifest; audio: Map<string, Buffer>; covers: Map<string, Buffer>; missing: number };

async function bundleCurrentProfile(): Promise<ProfileBundle> {
  const audio = new Map<string, Buffer>();
  const covers = new Map<string, Buffer>();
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
    await addCoverTo(covers, sound.cover);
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
    covers,
    missing,
  };
}

function backupStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function purgeTrash(): Promise<void> {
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

const UNDO_WINDOW_MS = 30_000;

export type LibraryIpcDeps = {
  persist(register?: boolean): Promise<string[]>;
  applyLoginItem(): void;
  updateTrayMenu(): void;
  showWindow(): void;
  ensureLinuxSink(): Promise<string>;
  linuxFuseReport(): Promise<{ present: boolean; hint: string }>;
  diagnosticsReport(devices: unknown): string;
  scanSoundsFolder(): Promise<Sound[]>;
};

export function registerLibraryIpc(deps: LibraryIpcDeps): void {
  const {
    persist,
    applyLoginItem,
    updateTrayMenu,
    showWindow,
    ensureLinuxSink,
    linuxFuseReport,
    diagnosticsReport,
    scanSoundsFolder,
  } = deps;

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
    const covers = new Map<string, Buffer>();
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
      await addCoverTo(covers, sound.cover);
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
    await fsp.writeFile(filePath, createPack(manifest, audio, covers));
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
    const { manifest, audio, covers } = parsePack(await fsp.readFile(filePath));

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
    const adoptedCovers = await adoptCovers(covers);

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
        ...(entry.artist ? { artist: entry.artist } : {}),
        ...(entry.album ? { album: entry.album } : {}),
        cover: availableCover(entry.cover, adoptedCovers),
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
    await fsp.writeFile(filePath, createProfile(bundle.manifest, bundle.audio, bundle.covers));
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
      { manifest, audio, covers: new Map(), missingAudio: [], hotkeyConflicts: [] },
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
    const adoptedCovers = await adoptCovers(parsed.covers);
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
            cover: availableCover(entry.cover, adoptedCovers),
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

  ipcMain.handle('window:show', () => {
    showWindow();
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
    await shell.openExternal('https://github.com/Dolfijn004/Sidetone');
  });

  // The VB-CABLE licence asks the app to name the vendor's page.
  ipcMain.handle('app:openCableSite', async () => {
    await shell.openExternal('https://vb-cable.com/');
  });
}
