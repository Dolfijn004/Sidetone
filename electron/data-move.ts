import * as fs from 'node:fs';
import * as path from 'node:path';

export type MoveResult = 'moved' | 'merged' | 'none' | 'failed';

/**
 * Move the data folder of the old app name to the new name.
 *
 * A rename is fast and atomic. If a file is locked, the files are copied and
 * the old folder is removed after the copy. An existing new folder keeps its
 * own files; only missing files come from the old folder.
 */
export function moveDataFolder(oldDir: string, newDir: string): MoveResult {
  if (!fs.existsSync(oldDir)) return 'none';

  if (!fs.existsSync(newDir)) {
    try {
      fs.renameSync(oldDir, newDir);
      return 'moved';
    } catch {
      // A file is locked. Copy below instead.
    }
  }

  try {
    fs.cpSync(oldDir, newDir, { recursive: true, force: false, errorOnExist: false });
  } catch {
    return fs.existsSync(path.join(newDir, 'library.json')) ? 'merged' : 'failed';
  }

  try {
    fs.rmSync(oldDir, { recursive: true, force: true });
  } catch {
    // The old folder stays behind. The app does not use it again.
  }
  return 'merged';
}

/** Rename the log files of the old name inside the data folder. */
export function renameLogFiles(dir: string): void {
  for (const suffix of ['', '.1']) {
    const from = path.join(dir, `soundboard.log${suffix}`);
    const to = path.join(dir, `sidetone.log${suffix}`);
    try {
      if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to);
    } catch {
      // A locked log is not a problem. The app writes a new file.
    }
  }
}
