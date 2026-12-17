import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Sound } from '../src/shared/helpers.js';
import type { PackSound } from './library-pack.js';
import type { ProfileSound } from './profile-pack.js';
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

export type AdoptedCovers = {
  /** Cover names that were actually written. */
  names: Set<string>;
  /** Undo the writes: remove new covers and put overwritten ones back. */
  rollback(): Promise<void>;
};

/** Write the cover files from a pack or profile into the covers folder. */
export async function adoptCovers(ctx: CoverIpcContext, covers: Map<string, Buffer>): Promise<AdoptedCovers> {
  const names = new Set<string>();
  const previous = new Map<string, Buffer | null>();
  if (covers.size) await fsp.mkdir(ctx.coversDir(), { recursive: true });
  for (const [name, data] of covers) {
    if (path.basename(name) !== name || !COVER_FILE_RE.test(name)) continue;
    const file = path.join(ctx.coversDir(), name);
    const before = await fsp.readFile(file).catch(() => null);
    try {
      await fsp.writeFile(file, data);
      names.add(name);
      previous.set(name, before);
    } catch (err) {
      ctx.log(`[cover] could not store ${name}: ${(err as Error).message}`);
    }
  }
  return {
    names,
    async rollback() {
      for (const [name, before] of previous) {
        const file = path.join(ctx.coversDir(), name);
        try {
          if (before === null) await fsp.rm(file, { force: true });
          else await fsp.writeFile(file, before);
        } catch (err) {
          ctx.log(`[cover] could not roll back ${name}: ${(err as Error).message}`);
        }
      }
    },
  };
}

/** Only keep a cover reference when its image is actually on disk. */
export function availableCover(ctx: CoverIpcContext, cover: string | undefined, adopted: Set<string>): string {
  if (!cover) return '';
  if (adopted.has(cover) || (COVER_FILE_RE.test(cover) && fileExists(path.join(ctx.coversDir(), cover)))) return cover;
  return '';
}
