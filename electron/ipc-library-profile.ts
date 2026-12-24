import { app, dialog, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  createProfile,
  MAX_PROFILE_BYTES,
  dedupeGlobalHotkeys,
  globalHotkeyKeys,
  parseProfile,
  PROFILE_EXTENSION,
  PROFILE_FORMAT,
  PROFILE_VERSION,
  readProfileManifestFromFile,
  type ParsedProfile,
  type ProfileManifest,
  type ProfileSound,
} from './profile-pack.js';
import {
  normalizeLibrary,
  normalizeSettings,
  normalizeSound,
  type NormalizeSettingsOptions,
} from './library-state.js';
import type { DeckController } from './deck.js';
import type { Library, Settings, Sound } from '../src/shared/helpers.js';
import { libraryTagList } from '../src/shared/tags.js';
import { themeBackground } from '../src/shared/themes.js';
import { adoptCovers, availableCover, type AdoptedCovers, type CoverIpcContext } from './ipc-library-covers.js';
import { profileSoundFrom, uniqueCollections } from './ipc-library-shared.js';
import type { StoreIpcContext } from './ipc-library-store.js';
import {
  autoBackupsDir,
  backupsDir,
  bumpLibraryRevision,
  getLibraryRevision,
  setLibraryRevision,
} from './ipc-library-store.js';
import { autoBackupTime, rememberRestoredAutoBackup } from './auto-backup.js';
import { bundleCurrentProfile } from './profile-bundle.js';
import { invalidatePendingDeletes } from './ipc-library-delete.js';

/** One entry in the backups folder: an automatic backup or a safety copy of a restore. */
type BackupEntry = {
  path: string;
  name: string;
  kind: 'auto' | 'restore';
  createdAt: string;
  soundCount: number;
  audioCount: number;
  collections: string[];
  bytes: number;
  missingAudio: string[];
};

function backupStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export type ProfileIpcContext = CoverIpcContext & StoreIpcContext & {
  setLibrary(next: Library): void;
  getDeck(): DeckController | null;
  getLastHotkeyFailures(): string[];
  applyLoginItem(): void;
  updateTrayMenu(): void;
  autoBackupsDir(): string;
  audioExt: Set<string>;
  soundHashes: Map<string, string>;
  isThemeAvailable?(themeId: string): boolean;
  themeBackground?(themeId: string): string;
};

export function registerProfileIpc(ctx: ProfileIpcContext): void {
  const themeOptions: NormalizeSettingsOptions = ctx.isThemeAvailable
    ? { isThemeAvailable: ctx.isThemeAvailable }
    : {};
  ipcMain.handle('profile:export', async () => {
    const win = ctx.getWin();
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

    const bundle = await bundleCurrentProfile(ctx);
    await fsp.writeFile(filePath, createProfile(bundle.manifest, bundle.audio, bundle.covers));
    ctx.log(
      `[profile] backed up ${bundle.manifest.sounds.length} sounds and all settings (${bundle.missing} files missing) to ${filePath}`,
    );
    return { path: filePath, count: bundle.manifest.sounds.length, missing: bundle.missing };
  });

  ipcMain.handle('profile:inspect', async () => {
    const win = ctx.getWin();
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
    const settings = normalizeSettings(
      parsed.manifest.settings as Partial<Settings>,
      (message) => ctx.log(message),
      themeOptions,
    );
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
      currentSounds: ctx.getLibrary().sounds.length,
      currentCollections: ctx.getLibrary().scenes.length,
    };
  });

  async function listRestoreBackups(): Promise<BackupEntry[]> {
    const root = backupsDir();
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return [];
    }
    const backups: BackupEntry[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('restore-')) continue;
      const dir = path.join(root, entry.name);
      let backupLibrary: Library;
      try {
        backupLibrary = normalizeLibrary(
          JSON.parse(await fsp.readFile(path.join(dir, 'library.json'), 'utf8')),
          (message) => ctx.log(message),
          themeOptions,
        );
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
          if (!file.isFile() || !ctx.audioExt.has(path.extname(file.name).toLowerCase())) continue;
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
        kind: 'restore',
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

  /** Automatic backups are single `.sbprofile` files in a Documents folder. */
  async function listAutoBackups(): Promise<BackupEntry[]> {
    const root = autoBackupsDir();
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return [];
    }
    const backups: BackupEntry[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const time = autoBackupTime(entry.name);
      if (time === null) continue;
      const file = path.join(root, entry.name);
      const stat = await fsp.stat(file).catch(() => null);
      if (!stat || stat.size > MAX_PROFILE_BYTES) continue;
      let manifest: ProfileManifest;
      try {
        manifest = await readProfileManifestFromFile(file);
      } catch {
        /* a damaged automatic backup is left out of the list */
        continue;
      }
      const exported = Date.parse(manifest.exportedAt);
      backups.push({
        path: file,
        name: entry.name,
        kind: 'auto',
        createdAt: Number.isNaN(exported) ? new Date(time).toISOString() : new Date(exported).toISOString(),
        soundCount: manifest.sounds.length,
        audioCount: manifest.sounds.length,
        collections: [...manifest.collections],
        bytes: stat.size,
        missingAudio: [],
      });
    }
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
      backupLibrary = normalizeLibrary(
        JSON.parse(await fsp.readFile(path.join(target, 'library.json'), 'utf8')),
        (message) => ctx.log(message),
        themeOptions,
      );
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
      tags: libraryTagList(backupLibrary.tags, backupLibrary.sounds),
      sounds,
    };
    return restoreParsedProfile(
      { manifest, audio, covers: new Map(), missingAudio: [], hotkeyConflicts: [] },
      `backup ${path.basename(target)}`,
    );
  }

  async function restoreParsedProfile(parsed: ParsedProfile, source: string) {
    const previous = ctx.getLibrary();
    const previousRevision = getLibraryRevision();
    const previousFiles = new Set(previous.sounds.map((sound) => path.basename(sound.file)).filter(Boolean));
    const normalizedSettings = normalizeSettings(
      parsed.manifest.settings as Partial<Settings>,
      (message) => ctx.log(message),
      themeOptions,
    );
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
    let adoptedCovers: AdoptedCovers | null = null;
    try {
      adoptedCovers = await adoptCovers(ctx, parsed.covers);
      for (const entry of parsed.manifest.sounds) {
        const data = parsed.audio.get(entry.file);
        if (!data) {
          skipped += 1;
          continue;
        }
        const stored = await ctx.storeBuffer(entry.file, data, true);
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
            cover: availableCover(ctx, entry.cover, adoptedCovers.names),
          }),
        );
      }

      ctx.setLibrary({
        version: 1,
        sounds,
        scenes: sceneNames,
        tags: libraryTagList(parsed.manifest.tags, parsed.manifest.sounds),
        settings,
      });
      // Bump before the write so an undo cannot splice an old sound into the new
      // library while persist() is running. A failed restore puts the revision back.
      bumpLibraryRevision();
      await ctx.persist(true);
    } catch (err) {
      ctx.setLibrary(previous);
      setLibraryRevision(previousRevision);
      for (const file of stagedFiles) {
        ctx.soundHashes.delete(file);
        await fsp.rm(path.join(ctx.soundsDir(), path.basename(file)), { force: true }).catch(() => undefined);
      }
      await adoptedCovers?.rollback();
      throw err;
    }

    // A restore replaces the library: open delete tokens are final now, and their
    // files go to the Recycle Bin instead of reappearing in the restored library.
    await invalidatePendingDeletes();
    ctx.applyLoginItem();
    const restoredWin = ctx.getWin();
    if (restoredWin && typeof restoredWin.setBackgroundColor === 'function') {
      restoredWin.setBackgroundColor((ctx.themeBackground ?? themeBackground)(settings.themeId));
    }
    ctx.updateTrayMenu();
    if (parsed.manifest.deck) ctx.getDeck()?.setProfile(parsed.manifest.deck);

    // Files from the replaced library would otherwise be picked up again by the
    // startup folder scan. Put them with the safety copy instead of deleting them.
    const newFiles = new Set(ctx.getLibrary().sounds.map((sound) => path.basename(sound.file)).filter(Boolean));
    let movedOld = 0;
    for (const name of previousFiles) {
      if (!name || newFiles.has(name)) continue;
      try {
        await fsp.mkdir(path.join(backupDir, 'sounds'), { recursive: true });
        await fsp.rename(path.join(ctx.soundsDir(), name), path.join(backupDir, 'sounds', name));
        ctx.soundHashes.delete(name);
        movedOld += 1;
      } catch (err) {
        ctx.log(`[profile] could not move old sound ${name} into the backup: ${(err as Error).message}`);
      }
    }

    ctx.log(
      `[restore] restored ${ctx.getLibrary().sounds.length} sounds, ${ctx.getLibrary().scenes.length} collections and all settings from ${source} (${skipped} skipped, ${hotkeysCleared} hotkeys cleared, ${movedOld} old files backed up)`,
    );
    return {
      library: ctx.getLibrary(),
      hotkeyFailures: ctx.getLastHotkeyFailures(),
      restored: ctx.getLibrary().sounds.length,
      skipped,
      collections: ctx.getLibrary().scenes.length,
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

  ipcMain.handle('backup:list', async () => {
    const [automatic, restores] = await Promise.all([listAutoBackups(), listRestoreBackups()]);
    return [...automatic, ...restores].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.name.localeCompare(a.name),
    );
  });

  ipcMain.handle('backup:restore', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { path?: unknown };
    const dir = typeof value.path === 'string' ? value.path : '';
    if (!dir) throw new Error('Choose a backup to restore.');
    const root = path.resolve(backupsDir());
    const autoRoot = path.resolve(autoBackupsDir());
    const target = path.resolve(dir);
    const inside = (folder: string) => target === folder || target.startsWith(`${folder}${path.sep}`);
    if (!inside(root) && !inside(autoRoot)) {
      throw new Error('That backup is outside the Sidetone backups folder.');
    }
    const stat = await fsp.stat(target).catch(() => null);
    if (!stat) throw new Error('That backup could not be found.');
    if (stat.isFile()) {
      if (!inside(autoRoot) || autoBackupTime(path.basename(target)) === null) {
        throw new Error('That is not an automatic Sidetone backup.');
      }
      // An automatic backup is a full profile, so it brings back covers,
      // settings, hotkeys and the Deck pages as well as the sounds.
      const restored = await restoreProfileFromPath(target);
      // The restored sound files get new names, so without this note the next
      // check would copy the same library again.
      await rememberRestoredAutoBackup(ctx, path.basename(target)).catch((err) => {
        ctx.log(`[backup] could not update the automatic backup state after a restore: ${(err as Error).message}`);
      });
      return restored;
    }
    return restoreBackupFromDir(target);
  });

  ipcMain.handle('backup:openFolder', async () => {
    await fsp.mkdir(backupsDir(), { recursive: true });
    await shell.openPath(backupsDir());
  });

  ipcMain.handle('backup:openAutoFolder', async () => {
    const dir = autoBackupsDir();
    await fsp.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });
}
