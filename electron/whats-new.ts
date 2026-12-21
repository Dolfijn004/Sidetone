import { ipcMain } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isNewerVersion } from './linux.js';

export const WHATS_NEW_STATE_FILE = 'whats-new.json';

export type ReleaseNote = { version: string; notes: string };

export type WhatsNewInfo = {
  currentVersion: string;
  releases: ReleaseNote[];
  showAfterUpdate: boolean;
};

type StoredWhatsNew = { lastSeenVersion: string };

/** Remove a leading v so `v1.2.0` and `1.2.0` name the same release. */
export function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

/** Newest release first. */
export function compareReleaseVersions(left: string, right: string): number {
  if (isNewerVersion(left, right)) return 1;
  if (isNewerVersion(right, left)) return -1;
  return 0;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read every release-notes/v<version>.md in the folder, newest first. */
export function readReleaseNotes(dir: string, log?: (message: string) => void): ReleaseNote[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    log?.(`[whats-new] could not read release notes: ${formatError(error)}`);
    return [];
  }
  const releases: ReleaseNote[] = [];
  for (const name of names) {
    const match = /^v(\d+(?:\.\d+)*)\.md$/i.exec(name);
    if (!match) continue;
    try {
      const notes = fs.readFileSync(path.join(dir, name), 'utf8');
      if (notes.trim()) releases.push({ version: match[1], notes });
    } catch (error) {
      log?.(`[whats-new] could not read ${name}: ${formatError(error)}`);
    }
  }
  return releases.sort((left, right) => compareReleaseVersions(left.version, right.version));
}

/** True when this data folder already holds Sidetone files from an earlier run. */
export function hasExistingAppData(userData: string): boolean {
  return ['library.json', 'deck.json', 'extensions.json', 'sounds'].some((name) =>
    fs.existsSync(path.join(userData, name)),
  );
}

/**
 * Decide whether the What's new window opens by itself. A stored older version
 * means an update. A missing state file is an existing install when the user
 * already has a library; a fresh install does not see the window.
 */
export function shouldShowAfterUpdate(input: {
  lastSeenVersion: string | null;
  currentVersion: string;
  hadExistingInstall: boolean;
}): boolean {
  const current = normalizeVersion(input.currentVersion);
  if (!input.lastSeenVersion) return input.hadExistingInstall;
  const seen = normalizeVersion(input.lastSeenVersion);
  if (seen === current) return false;
  return isNewerVersion(seen, current);
}

function readStoredVersion(file: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoredWhatsNew>;
    if (typeof parsed.lastSeenVersion === 'string' && parsed.lastSeenVersion.trim()) {
      return parsed.lastSeenVersion.trim();
    }
  } catch {
    /* no state yet, or an unreadable state file: treat it as a first sight */
  }
  return null;
}

function writeStoredVersion(file: string, version: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const state: StoredWhatsNew = { lastSeenVersion: version };
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

export type WhatsNewOptions = {
  userData: string;
  releasesDir: string;
  currentVersion: string;
  hadExistingInstall: boolean;
  log?: (message: string) => void;
};

/**
 * Bundles the release notes for the What's new window. The first request from
 * the window consumes the after-update flag and records the current version,
 * so the notes open automatically once per update and never after a restart.
 */
export function createWhatsNew(options: WhatsNewOptions) {
  const currentVersion = normalizeVersion(options.currentVersion);
  const releases = readReleaseNotes(options.releasesDir, options.log);
  const stateFile = path.join(options.userData, WHATS_NEW_STATE_FILE);
  const lastSeen = readStoredVersion(stateFile);
  const hasCurrentNotes = releases.some((release) => normalizeVersion(release.version) === currentVersion);
  const pending =
    hasCurrentNotes &&
    shouldShowAfterUpdate({
      lastSeenVersion: lastSeen,
      currentVersion,
      hadExistingInstall: options.hadExistingInstall,
    });
  let consumed = false;

  function getInfo(): WhatsNewInfo {
    const showAfterUpdate = !consumed && pending;
    if (!consumed) {
      consumed = true;
      try {
        writeStoredVersion(stateFile, currentVersion);
      } catch (error) {
        options.log?.(`[whats-new] could not save seen version: ${formatError(error)}`);
      }
    }
    return {
      currentVersion,
      releases: releases.map((release) => ({ ...release })),
      showAfterUpdate,
    };
  }

  function registerIpc(): void {
    ipcMain.handle('whats-new:get', () => getInfo());
  }

  return { getInfo, registerIpc };
}
