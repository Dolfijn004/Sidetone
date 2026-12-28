/** Shared size checks for the single 5 MB theme storage budget. */
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

/** Total bytes of loose custom CSS snippet files in the themes folder. */
export async function looseCssBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.css')) continue;
    try {
      total += (await fsp.stat(path.join(dir, entry.name))).size;
    } catch {
      // The file may be removed between readdir and stat.
    }
  }
  return total;
}

/** Total disk bytes of the themes folder, including theme folders, backups and snippets. */
export async function themesFolderBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw err;
  }
  let total = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await themesFolderBytes(full);
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      total += (await fsp.stat(full)).size;
    } catch {
      // The file may be removed between readdir and stat.
    }
  }
  return total;
}
