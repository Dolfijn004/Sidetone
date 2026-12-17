import { dialog, ipcMain } from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Sound } from '../src/shared/helpers.js';
import { cleanCollectionName } from './ipc-library-shared.js';
import {
  AUDIO_EXT_LIST,
  coversDir,
  getLibrary,
  getWin,
  log,
  slug,
  soundsDir,
  storeBuffer,
} from './ipc-library-store.js';

export type RecordIpcDeps = {
  persist: (register?: boolean) => Promise<string[]>;
};

export function registerRecordIpc(deps: RecordIpcDeps): void {
  const { persist } = deps;

  ipcMain.handle('sounds:import', async () => {
    const win = getWin();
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
    getLibrary().sounds.push(...created);
    await persist(false);
    return { created, skipped };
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
    const library = getLibrary();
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
    getLibrary().sounds.push(...created);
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
    const sound = getLibrary().sounds.find((entry) => entry.id === String(id));
    if (!sound) throw new Error('That sound no longer exists.');
    const win = getWin();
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
}
