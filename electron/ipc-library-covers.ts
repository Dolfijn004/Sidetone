import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { COVER_FILE_RE } from './sound-fields.js';
import { fileExists } from './ipc-library-store.js';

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
    let before: Buffer | null;
    try {
      before = await fsp.readFile(file);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        ctx.log(`[cover] could not read ${name}: ${(err as Error).message}`);
        continue;
      }
      before = null;
    }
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
