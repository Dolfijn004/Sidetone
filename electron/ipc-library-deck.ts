import { clipboard, ipcMain } from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Sound } from '../src/shared/helpers.js';
import type { DeckController, DeckFolderChange, DeckPageChange, DeckSnapshot } from './deck.js';
import { navPlan } from './deck-nav.js';
import { readStreamDockBoard } from './deck-import.js';
import type { StoreIpcContext } from './ipc-library-store.js';

export type DeckIpcContext = Pick<StoreIpcContext, 'getLibrary' | 'getWin' | 'persist' | 'storeBuffer'> & {
  getDeck(): DeckController | null;
  ensureDirs(): void;
  log(message: string): void;
};

export function registerDeckIpc(ctx: DeckIpcContext): void {
  const { getDeck, getLibrary, getWin, persist, ensureDirs, storeBuffer, log } = ctx;

  // The deck lives in this process: the window only asks for its state and hands
  // over the images it draws. Every handler stays harmless while it is off.
  const deckSnapshot = (): DeckSnapshot =>
    getDeck()?.snapshot() ?? {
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
    const deck = getDeck();
    if (!deck) return deckSnapshot();
    return deck.setEnabled(enabled === true);
  });
  ipcMain.handle('deck:setControl', (_event, payload: unknown) => {
    const deck = getDeck();
    if (!deck) return deckSnapshot();
    const value = (payload ?? {}) as { kind?: unknown; index?: unknown; soundId?: unknown };
    if (value.kind !== 'key' && value.kind !== 'side' && value.kind !== 'encoder') return deckSnapshot();
    const soundId = typeof value.soundId === 'string' ? value.soundId : '';
    return deck.setControl(value.kind, Number(value.index), soundId);
  });
  // Undo and redo of the changes a user regrets: a deleted page or folder, a
  // cleared key, a renamed page, a board brought over. The list lives in the
  // main process, so the window only asks for the board it gets back.
  ipcMain.handle('deck:undo', () => {
    const deck = getDeck();
    return deck ? deck.undo() : deckSnapshot();
  });
  ipcMain.handle('deck:redo', () => {
    const deck = getDeck();
    return deck ? deck.redo() : deckSnapshot();
  });
  ipcMain.handle('deck:select', (_event, slot: unknown) => {
    const deck = getDeck();
    if (!deck) return deckSnapshot();
    return deck.selectSlot(Number(slot));
  });
  // The pages of the board: the window turns them, picks one, adds one, removes
  // one or renames the one it shows. The deck itself turns them from its side keys.
  ipcMain.handle('deck:page', (_event, payload: unknown) => {
    const deck = getDeck();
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
    const deck = getDeck();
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
          getLibrary().sounds.push(stored.sound);
          created.push(stored.sound);
        }
        ids.set(entry.id, sound.id);
      }
      if (created.length) await persist(false);
      const pages = board.pages.map((page) => ({
        name: page.name,
        keys: page.keys.map((id) => ids.get(id) ?? ''),
      }));
      getDeck()?.setPages(pages);
      // One message for the whole board: fifty pads do not need fifty toasts.
      if (created.length) getWin()?.webContents.send('sounds:imported', created);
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
      const deck = getDeck();
      if (!deck || !Array.isArray(payload)) return false;
      deck.receive(Buffer.from(payload.map((byte) => Number(byte) & 0xff)));
      return true;
    });
  }
  // The deck report is the one file a user can send back when a deck is not
  // recognised: the HID devices, the model that was chosen and the first
  // reports in hex. It goes to the clipboard, like the app diagnostics.
  ipcMain.handle('deck:report', () => {
    const deck = getDeck();
    if (!deck) return '';
    const text = deck.report();
    clipboard.writeText(text);
    log('[deck] report copied');
    return text;
  });
  ipcMain.handle('deck:images', (_event, payload: unknown) => {
    const deck = getDeck();
    if (!deck || !Array.isArray(payload)) return;
    for (const entry of payload) {
      const value = (entry ?? {}) as { slot?: unknown; data?: unknown };
      if (typeof value.data !== 'string') continue;
      deck.pushImage(Number(value.slot), value.data);
    }
  });
}
