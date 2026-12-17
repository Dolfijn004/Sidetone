import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Library, Sound } from '../src/shared/helpers.js';
import {
  createPack,
  MAX_PACK_BYTES,
  PACK_FORMAT,
  PACK_VERSION,
  parsePack,
  type PackManifest,
  type PackSound,
} from './library-pack.js';
import type { ProfileSound } from './profile-pack.js';
import { normalizeSound } from './library-state.js';
import { COVER_FILE_RE } from './sound-fields.js';
import { fileExists } from './ipc-library-store.js';

export function packSoundFrom(sound: Sound): PackSound {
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

export function uniqueCollections(values: unknown[]): string[] {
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

export function profileSoundFrom(sound: Sound): ProfileSound {
  return {
    ...packSoundFrom(sound),
    id: sound.id,
    hotkey: sound.hotkey,
    order: sound.order,
    plays: sound.plays,
  };
}

export type CoverIpcContext = {
  coversDir(): string;
  log(message: string): void;
};

export async function addCoverTo(
  ctx: CoverIpcContext,
  covers: Map<string, Buffer>,
  cover: string | undefined,
): Promise<void> {
  if (!cover || covers.has(cover) || !COVER_FILE_RE.test(cover)) return;
  try {
    covers.set(cover, await fsp.readFile(path.join(ctx.coversDir(), cover)));
  } catch {
    /* a missing cover only leaves the art out of the bundle */
  }
}

/** Write the cover files from a pack or profile into the covers folder. */
export async function adoptCovers(ctx: CoverIpcContext, covers: Map<string, Buffer>): Promise<Set<string>> {
  const adopted = new Set<string>();
  if (!covers.size) return adopted;
  await fsp.mkdir(ctx.coversDir(), { recursive: true });
  for (const [name, data] of covers) {
    if (path.basename(name) !== name || !COVER_FILE_RE.test(name)) continue;
    try {
      await fsp.writeFile(path.join(ctx.coversDir(), name), data);
      adopted.add(name);
    } catch (err) {
      ctx.log(`[cover] could not store ${name}: ${(err as Error).message}`);
    }
  }
  return adopted;
}

/** Only keep a cover reference when its image is actually on disk. */
export function availableCover(ctx: CoverIpcContext, cover: string | undefined, adopted: Set<string>): string {
  if (!cover) return '';
  if (adopted.has(cover) || (COVER_FILE_RE.test(cover) && fileExists(path.join(ctx.coversDir(), cover)))) return cover;
  return '';
}

export type PackIpcContext = CoverIpcContext & {
  getLibrary(): Library;
  getWin(): BrowserWindow | null;
  persist(register?: boolean): Promise<string[]>;
  soundsDir(): string;
  storeBuffer(
    originalName: string,
    data: Buffer,
    allowDuplicate?: boolean,
  ): Promise<{ sound: Sound | null; duplicate: Sound | null }>;
};

export function registerPackIpc(ctx: PackIpcContext): void {
  ipcMain.handle('library:export', async (_event, payload: unknown) => {
    const win = ctx.getWin();
    if (!win) return null;
    const requested = (payload as { ids?: unknown } | undefined)?.ids;
    const selectedIds = Array.isArray(requested)
      ? new Set(requested.filter((id): id is string => typeof id === 'string'))
      : null;
    if (selectedIds && !selectedIds.size) throw new Error('Select at least one sound to export.');
    const selected = selectedIds !== null;
    const exportSounds = selectedIds
      ? ctx.getLibrary().sounds.filter((sound) => selectedIds.has(sound.id))
      : ctx.getLibrary().sounds;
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
        audio.set(name, await fsp.readFile(path.join(ctx.soundsDir(), name)));
      } catch {
        missing += 1;
        continue;
      }
      await addCoverTo(ctx, covers, sound.cover);
      sounds.push(packSoundFrom(sound));
    }

    const usedScenes = new Set(exportSounds.map((sound) => sound.scene).filter(Boolean));
    const manifest: PackManifest = {
      format: PACK_FORMAT,
      version: PACK_VERSION,
      app: 'Sidetone',
      exportedAt: new Date().toISOString(),
      collections: selected
        ? ctx.getLibrary().scenes.filter((scene) => usedScenes.has(scene))
        : ctx.getLibrary().scenes,
      sounds,
    };
    await fsp.writeFile(filePath, createPack(manifest, audio, covers));
    ctx.log(`[pack] exported ${sounds.length} ${selected ? 'selected ' : ''}sounds (${missing} files missing) to ${filePath}`);
    return { path: filePath, count: sounds.length, missing };
  });

  ipcMain.handle('library:inspectPack', async () => {
    const win = ctx.getWin();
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
    const sceneAliases = new Map(ctx.getLibrary().scenes.map((scene) => [scene.toLowerCase(), scene]));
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
    const adoptedCovers = await adoptCovers(ctx, covers);

    let order = ctx.getLibrary().sounds.reduce((max, sound) => Math.max(max, sound.order ?? 0), -1) + 1;
    const created: Sound[] = [];
    let skipped = 0;
    for (const entry of manifest.sounds) {
      const data = audio.get(entry.file);
      if (!data) {
        skipped += 1;
        continue;
      }
      const scene = mode === 'keep' ? ensureScene(entry.collection) : targetScene;
      const stored = await ctx.storeBuffer(entry.file, data);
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
        cover: availableCover(ctx, entry.cover, adoptedCovers),
      });
      order += 1;
      created.push(sound);
      ctx.getLibrary().sounds.push(sound);
    }

    const collections: string[] = [];
    if (created.length && mode === 'keep') {
      // A complete pack also carries collections that happen to be empty. Keep
      // that structure, but only when the import actually added something.
      for (const name of manifest.collections) ensureScene(name);
    }
    if (created.length) {
      for (const name of newScenes) {
        if (ctx.getLibrary().scenes.some((scene) => scene.toLowerCase() === name.toLowerCase())) continue;
        ctx.getLibrary().scenes.push(name);
        collections.push(name);
      }
    }
    if (created.length) await ctx.persist(false);
    const destination = mode === 'keep' ? 'their pack collections' : collection || 'the main list';
    ctx.log(
      `[pack] imported ${created.length} sounds into ${destination} (${skipped} skipped, ${collections.length} new collections)`,
    );
    return { created, skipped, collections };
  });
}
