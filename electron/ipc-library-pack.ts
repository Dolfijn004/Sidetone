import { app, dialog, ipcMain } from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Sound } from '../src/shared/helpers.js';
import { libraryTagList, mergeTagLists } from '../src/shared/tags.js';
import { syncCollectionColors } from '../src/shared/pad-color.js';
import {
  createPack,
  MAX_PACK_BYTES,
  PACK_FORMAT,
  PACK_VERSION,
  parsePack,
  type PackManifest,
  type PackSound,
} from './library-pack.js';
import { normalizeSound } from './library-state.js';
import {
  addCoverTo,
  adoptCovers,
  availableCover,
  type CoverIpcContext,
} from './ipc-library-covers.js';
import { cleanCollectionName, packSoundFrom } from './ipc-library-shared.js';
import type { StoreIpcContext } from './ipc-library-store.js';

export type PackIpcContext = CoverIpcContext & StoreIpcContext;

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
    const exportCollections = selected
      ? ctx.getLibrary().scenes.filter((scene) => usedScenes.has(scene))
      : ctx.getLibrary().scenes;
    const manifest: PackManifest = {
      format: PACK_FORMAT,
      version: PACK_VERSION,
      app: 'Sidetone',
      exportedAt: new Date().toISOString(),
      collections: exportCollections,
      collectionColors: syncCollectionColors(exportCollections, ctx.getLibrary().collectionColors),
      // A full export carries every library tag, including ones no sound uses.
      tags: selected
        ? libraryTagList(undefined, sounds)
        : libraryTagList(ctx.getLibrary().tags, exportSounds),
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
    const packColors = new Map(
      Object.entries(manifest.collectionColors).map(([name, color]) => [name.toLowerCase(), color]),
    );
    const pendingColors: Record<string, string> = {};
    const newScenes: string[] = [];
    const ensureScene = (raw: unknown, withPackColor = false): string => {
      const name = cleanCollectionName(raw);
      if (!name) return '';
      const key = name.toLowerCase();
      const packColor = withPackColor ? packColors.get(key) : '';
      const existing = sceneAliases.get(key);
      if (existing !== undefined) {
        if (packColor && !ctx.getLibrary().collectionColors?.[existing]) pendingColors[existing] = packColor;
        return existing;
      }
      sceneAliases.set(key, name);
      newScenes.push(name);
      if (packColor) pendingColors[name] = packColor;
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
      const scene = mode === 'keep' ? ensureScene(entry.collection, true) : targetScene;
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
        tags: entry.tags,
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
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {}),
        cover: availableCover(ctx, entry.cover, adoptedCovers.names),
      });
      order += 1;
      created.push(sound);
      ctx.getLibrary().sounds.push(sound);
    }

    const collections: string[] = [];
    if (created.length && mode === 'keep') {
      // A complete pack also carries collections that happen to be empty. Keep
      // that structure, but only when the import actually added something.
      for (const name of manifest.collections) ensureScene(name, true);
    }
    if (created.length) {
      for (const name of newScenes) {
        if (ctx.getLibrary().scenes.some((scene) => scene.toLowerCase() === name.toLowerCase())) continue;
        ctx.getLibrary().scenes.push(name);
        collections.push(name);
      }
      const library = ctx.getLibrary();
      library.collectionColors = syncCollectionColors(library.scenes, {
        ...library.collectionColors,
        ...pendingColors,
      });
    }
    if (created.length) {
      const library = ctx.getLibrary();
      library.tags = mergeTagLists(
        library.tags,
        manifest.tags,
        ...created.map((sound) => sound.tags),
      );
      await ctx.persist(false);
    }
    const destination = mode === 'keep' ? 'their pack collections' : collection || 'the main list';
    ctx.log(
      `[pack] imported ${created.length} sounds into ${destination} (${skipped} skipped, ${collections.length} new collections)`,
    );
    return {
      created,
      skipped,
      collections,
      collectionColors: { ...ctx.getLibrary().collectionColors },
      tags: [...ctx.getLibrary().tags],
    };
  });
}
