import { app, clipboard, ipcMain, shell, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { normalizeLibrary, normalizeSettings, normalizeSound } from './library-state.js';
import { defaultSettings, type Library, type Settings, type Sound } from '../src/shared/helpers.js';
import type { DeckController, DeckFolderChange, DeckPageChange, DeckSnapshot } from './deck.js';
import { navPlan } from './deck-nav.js';
import { readStreamDockBoard } from './deck-import.js';
import { installVbCable } from './vb-cable.js';
import { isWindows } from './linux.js';
import { registerDeleteIpc } from './ipc-library-delete.js';
import { registerProfileIpc } from './ipc-library-profile.js';
import { buildSound, fileExists, hashBytes, prettyName, slug } from './ipc-library-store.js';
import { registerPackIpc } from './ipc-library-pack.js';

export { buildSound, fileExists, prettyName, slug } from './ipc-library-store.js';
export { cleanCollectionName } from './ipc-library-pack.js';
export { purgeTrash } from './ipc-library-delete.js';

export const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.oga', '.opus', '.flac', '.m4a', '.aac', '.webm']);
export const AUDIO_EXT_LIST = [...AUDIO_EXT].map((ext) => ext.slice(1));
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

type StoreResult = { sound: Sound | null; duplicate: Sound | null };

export const soundHashes = new Map<string, string>();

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

  registerPackIpc({
    getLibrary: () => library,
    getWin: () => win,
    persist,
    soundsDir,
    coversDir,
    log,
    storeBuffer,
  });

  registerProfileIpc({
    getLibrary: () => library,
    setLibrary: (next) => {
      library = next;
    },
    getWin: () => win,
    getDeck: () => deck,
    getLastHotkeyFailures: () => lastHotkeyFailures,
    persist,
    applyLoginItem,
    updateTrayMenu,
    soundsDir,
    coversDir,
    log,
    audioExt: AUDIO_EXT,
    soundHashes,
    storeBuffer,
  });

  ipcMain.handle('window:show', () => {
    showWindow();
  });

  registerDeleteIpc({
    getLibrary: () => library,
    getLastHotkeyFailures: () => lastHotkeyFailures,
    persist,
    soundHashes,
    soundsDir,
  });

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
