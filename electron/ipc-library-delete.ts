import { app, ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Library, Sound } from '../src/shared/helpers.js';

type DeleteOutcome = { hotkeyFailures: string[]; token: string | null; count: number };
type PendingDelete = {
  token: string;
  items: { sound: Sound; stored: string; index: number }[];
  timer: NodeJS.Timeout;
  revision: number;
};

const pendingDeletes = new Map<string, PendingDelete>();
const trashRoot = (): string => path.join(app.getPath('userData'), 'trash');
const UNDO_WINDOW_MS = 30_000;

export type DeleteIpcContext = {
  getLibrary(): Library;
  getLibraryRevision(): number;
  getLastHotkeyFailures(): string[];
  persist(register?: boolean): Promise<string[]>;
  soundHashes: Map<string, string>;
  soundsDir(): string;
};

/** Leftovers from a crash or a quit during an undo window still end up in the Recycle Bin. */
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

/** A profile or backup restore replaces the library, so old delete tokens are final. */
export async function invalidatePendingDeletes(): Promise<void> {
  for (const token of [...pendingDeletes.keys()]) await finalizeDelete(token);
}

export function registerDeleteIpc(ctx: DeleteIpcContext): void {
  async function deleteSoundsById(ids: string[]): Promise<DeleteOutcome> {
    const wanted = new Set(ids);
    const removed = ctx.getLibrary().sounds.filter((sound) => wanted.has(sound.id));
    if (!removed.length) return { hotkeyFailures: ctx.getLastHotkeyFailures(), token: null, count: 0 };

    const revision = ctx.getLibraryRevision();
    const indexes = new Map(ctx.getLibrary().sounds.map((sound, index) => [sound.id, index] as const));
    const token = randomUUID();
    const dir = path.join(trashRoot(), token);
    if (removed.some((sound) => sound.file)) await fsp.mkdir(dir, { recursive: true }).catch(() => undefined);

    // The files wait in an app-side trash folder for the undo window, then move to the
    // Windows Recycle Bin. Undo is therefore a rename, not a re-download.
    const items: PendingDelete['items'] = [];
    for (const sound of removed) {
      const index = indexes.get(sound.id) ?? ctx.getLibrary().sounds.length;
      const stored = sound.file ? path.basename(sound.file) : '';
      if (!stored) {
        items.push({ sound, stored: '', index });
        continue;
      }
      try {
        await fsp.rename(path.join(ctx.soundsDir(), stored), path.join(dir, stored));
        items.push({ sound, stored, index });
      } catch {
        // The file was already gone; the library entry can still be restored.
        items.push({ sound, stored: '', index });
      }
      ctx.soundHashes.delete(stored);
    }

    ctx.getLibrary().sounds = ctx.getLibrary().sounds.filter((sound) => !wanted.has(sound.id));
    const timer = setTimeout(() => void finalizeDelete(token), UNDO_WINDOW_MS);
    timer.unref();
    pendingDeletes.set(token, { token, items, timer, revision });
    return {
      hotkeyFailures: await ctx.persist(removed.some((sound) => sound.hotkey)),
      token,
      count: removed.length,
    };
  }

  async function undoDeleteById(token: string): Promise<{
    hotkeyFailures: string[];
    restored: { sound: Sound; index: number }[];
  }> {
    const pending = pendingDeletes.get(token);
    if (!pending) return { hotkeyFailures: ctx.getLastHotkeyFailures(), restored: [] };
    // A restore swaps the library: a token from before that swap is final.
    if (pending.revision !== ctx.getLibraryRevision()) {
      await finalizeDelete(pending.token);
      return { hotkeyFailures: ctx.getLastHotkeyFailures(), restored: [] };
    }
    pendingDeletes.delete(pending.token);
    clearTimeout(pending.timer);
    const dir = path.join(trashRoot(), pending.token);
    const restored: { sound: Sound; index: number }[] = [];
    for (const item of [...pending.items].sort((a, b) => a.index - b.index)) {
      if (item.stored) {
        await fsp.rename(path.join(dir, item.stored), path.join(ctx.soundsDir(), item.stored)).catch(() => undefined);
      }
      const index = Math.min(Math.max(0, item.index), ctx.getLibrary().sounds.length);
      ctx.getLibrary().sounds.splice(index, 0, item.sound);
      restored.push({ sound: item.sound, index });
    }
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    return {
      hotkeyFailures: await ctx.persist(restored.some((entry) => entry.sound.hotkey)),
      restored,
    };
  }

  ipcMain.handle('library:deleteSound', async (_event, id: unknown) => deleteSoundsById([String(id)]));

  ipcMain.handle('library:deleteSounds', async (_event, ids: unknown) =>
    deleteSoundsById(Array.isArray(ids) ? ids.map((id) => String(id)) : []),
  );

  ipcMain.handle('library:undoDelete', async (_event, token: unknown) => undoDeleteById(String(token)));
}
