import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { Library } from '../src/shared/helpers.js';
import type { ThemeDocumentRecord } from '../src/shared/theme-format.js';
import type { ThemeCssSnippetRecord } from '../src/shared/theme-css.js';
import { bundleCurrentProfile, type ProfileBundleContext } from './profile-bundle.js';
import { createProfile, MAX_PROFILE_BYTES } from './profile-pack.js';
import { snapshotSnippetsForProfile, snapshotThemesForProfile } from './theme-management.js';

/**
 * Automatic full backups: one `.sbprofile` holding every sound, cover, setting,
 * collection and deck page. A new backup is made at most once a day, only when
 * the library changed. The newest few stay in a "Sidetone Backups" folder in
 * the user's Documents, apart from the live data folder.
 */

export const AUTO_BACKUP_KEEP = 3;
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const AUTO_BACKUP_CHECK_MS = 30 * 60 * 1000;
export const AUTO_BACKUP_START_DELAY_MS = 10 * 1000;
const AUTO_BACKUP_STATE_FILE = 'auto-state.json';

const AUTO_BACKUP_RE = /^auto-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.sbprofile$/;

export type AutoBackupState = { fingerprint: string; file: string; at: string };

/** The time is part of the file name, so the folder keeps a stable order. */
export function autoBackupName(date: Date): string {
  return `auto-${date.toISOString().replace(/[:.]/g, '-')}.sbprofile`;
}

/** The moment an automatic backup was named for, or null for any other file. */
export function autoBackupTime(name: string): number | null {
  const match = AUTO_BACKUP_RE.exec(name);
  if (!match) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
  return Number.isNaN(time) ? null : time;
}

/** What counts as a library or theme change for an automatic backup. */
export function stateFingerprint(
  library: Library,
  deck: unknown = null,
  themes: ThemeDocumentRecord[] | null = null,
  snippets: ThemeCssSnippetRecord[] | null = null,
): string {
  return createHash('sha1')
    .update(
      JSON.stringify({
        sounds: library.sounds,
        scenes: library.scenes,
        collectionColors: library.collectionColors ?? {},
        tags: library.tags ?? [],
        settings: library.settings,
        deck: deck ?? null,
        themes: themes ?? [],
        snippets: snippets ?? [],
      }),
    )
    .digest('hex');
}

export type AutoBackupPlan =
  | { create: false; reason: 'empty' | 'unchanged' | 'recent' }
  | { create: true; name: string; remove: string[] };

/** Decide whether this moment needs a new automatic backup, and which old ones go. */
export function planAutoBackup(input: {
  now: Date;
  soundCount: number;
  fingerprint: string;
  names: string[];
  state: AutoBackupState | null;
}): AutoBackupPlan {
  if (input.soundCount <= 0) return { create: false, reason: 'empty' };
  if (input.state?.fingerprint === input.fingerprint) return { create: false, reason: 'unchanged' };

  const existing = input.names
    .map((name) => ({ name, time: autoBackupTime(name) }))
    .filter((entry): entry is { name: string; time: number } => entry.time !== null)
    .sort((a, b) => a.time - b.time);
  const newest = existing[existing.length - 1];
  if (newest && input.now.getTime() - newest.time < AUTO_BACKUP_INTERVAL_MS) {
    return { create: false, reason: 'recent' };
  }

  const name = autoBackupName(input.now);
  const all = [...existing.map((entry) => entry.name), name];
  const remove = all.slice(0, Math.max(0, all.length - AUTO_BACKUP_KEEP));
  return { create: true, name, remove };
}

export async function readAutoBackupState(file: string): Promise<AutoBackupState | null> {
  try {
    const value = JSON.parse(await fsp.readFile(file, 'utf8')) as Partial<AutoBackupState>;
    if (typeof value.fingerprint === 'string' && typeof value.file === 'string') {
      return {
        fingerprint: value.fingerprint,
        file: value.file,
        at: typeof value.at === 'string' ? value.at : '',
      };
    }
  } catch {
    /* no state yet, or an unreadable state file: the backups themselves decide */
  }
  return null;
}

async function writeAutoBackupState(file: string, state: AutoBackupState): Promise<void> {
  const temp = `${file}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(state, null, 2), 'utf8');
  await fsp.rename(temp, file);
}

export type AutoBackupOutcome = 'created' | 'skipped' | 'failed';

export type AutoBackupRunner = {
  /** Run one check now. Never throws: a failed backup is logged and the app goes on. */
  check(): Promise<AutoBackupOutcome>;
  /** Run a check a few seconds after start, then one every half hour while the app is open. */
  start(): void;
  stop(): void;
};

export type AutoBackupContext = ProfileBundleContext & { autoBackupsDir(): string };

function snapshotRunnerThemes(ctx: AutoBackupContext): Promise<ThemeDocumentRecord[]> {
  return snapshotThemesForProfile(ctx.getThemeService());
}

function snapshotRunnerSnippets(ctx: AutoBackupContext): Promise<ThemeCssSnippetRecord[]> {
  return snapshotSnippetsForProfile(ctx.getThemeCssStore?.() ?? null);
}

/** After a restore from an automatic backup, remember that the library matches it. */
export async function rememberRestoredAutoBackup(ctx: AutoBackupContext, file: string): Promise<void> {
  const library = ctx.getLibrary();
  let deck: unknown = null;
  try {
    deck = ctx.getDeck()?.profile() ?? null;
  } catch {
    deck = null;
  }
  const themes = await snapshotRunnerThemes(ctx);
  const snippets = await snapshotRunnerSnippets(ctx);
  await writeAutoBackupState(path.join(ctx.autoBackupsDir(), AUTO_BACKUP_STATE_FILE), {
    fingerprint: stateFingerprint(library, deck, themes, snippets),
    file,
    at: new Date().toISOString(),
  });
}

export function createAutoBackupRunner(
  ctx: AutoBackupContext,
  options: { now?: () => Date } = {},
): AutoBackupRunner {
  const now = options.now ?? (() => new Date());
  let running = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let firstTimer: ReturnType<typeof setTimeout> | null = null;

  function deckProfile(): unknown {
    try {
      return ctx.getDeck()?.profile() ?? null;
    } catch {
      return null;
    }
  }

  async function check(): Promise<AutoBackupOutcome> {
    if (running) return 'skipped';
    running = true;
    try {
      const dir = ctx.autoBackupsDir();
      const names: string[] = [];
      const stale: string[] = [];
      try {
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (autoBackupTime(entry.name) !== null) names.push(entry.name);
          else if (autoBackupTime(entry.name.replace(/\.tmp$/, '')) !== null) stale.push(entry.name);
        }
      } catch {
        /* the backups folder does not exist yet */
      }
      // A quit in the middle of a write can leave a half-written file behind.
      for (const old of stale) {
        await fsp.rm(path.join(dir, old), { force: true }).catch(() => undefined);
      }
      const stateFile = path.join(dir, AUTO_BACKUP_STATE_FILE);
      const state = await readAutoBackupState(stateFile);
      const library = ctx.getLibrary();
      const stamp = now();
      const themes = await snapshotRunnerThemes(ctx);
      const snippets = await snapshotRunnerSnippets(ctx);
      const fingerprint = stateFingerprint(library, deckProfile(), themes, snippets);
      const plan = planAutoBackup({
        now: stamp,
        soundCount: library.sounds.length,
        fingerprint,
        names,
        state,
      });
      if (!plan.create) return 'skipped';

      const bundle = await bundleCurrentProfile(ctx, stamp.toISOString());
      if (!bundle.manifest.sounds.length) return 'skipped';
      // A restore, delete or edit while the files were read would leave this
      // backup incomplete. Drop it and let a later check try again.
      const afterThemes = await snapshotRunnerThemes(ctx);
      const afterSnippets = await snapshotRunnerSnippets(ctx);
      if (stateFingerprint(ctx.getLibrary(), deckProfile(), afterThemes, afterSnippets) !== fingerprint) {
        ctx.log('[backup] library changed during the automatic backup; skipped');
        return 'skipped';
      }
      await fsp.mkdir(dir, { recursive: true });
      const zip = createProfile(bundle.manifest, bundle.audio, bundle.covers);
      if (zip.length > MAX_PROFILE_BYTES) {
        ctx.log(
          `[backup] automatic backup skipped: the library is larger than ${Math.round(MAX_PROFILE_BYTES / (1024 * 1024))} MB`,
        );
        await writeAutoBackupState(stateFile, { fingerprint, file: '', at: stamp.toISOString() }).catch((err) => {
          ctx.log(`[backup] could not save the automatic backup state: ${(err as Error).message}`);
        });
        return 'skipped';
      }

      const target = path.join(dir, plan.name);
      const temp = `${target}.tmp`;
      try {
        await fsp.writeFile(temp, zip);
        await fsp.rename(temp, target);
      } catch (err) {
        await fsp.rm(temp, { force: true }).catch(() => undefined);
        throw err;
      }
      for (const old of plan.remove) {
        await fsp.rm(path.join(dir, old), { force: true }).catch((err) => {
          ctx.log(`[backup] could not remove old automatic backup ${old}: ${(err as Error).message}`);
        });
      }
      await writeAutoBackupState(stateFile, { fingerprint, file: plan.name, at: stamp.toISOString() }).catch(
        (err) => {
          ctx.log(`[backup] could not save the automatic backup state: ${(err as Error).message}`);
        },
      );
      ctx.log(
        `[backup] automatic backup ${plan.name}: ${bundle.manifest.sounds.length} sounds, ${themes.length} custom themes, ${snippets.length} custom CSS snippets, ${bundle.missing} missing files, ${(
          zip.length /
          (1024 * 1024)
        ).toFixed(1)} MB`,
      );
      return 'created';
    } catch (err) {
      ctx.log(`[backup] automatic backup failed: ${(err as Error).message}`);
      return 'failed';
    } finally {
      running = false;
    }
  }

  return {
    check,
    start() {
      if (timer) return;
      // Let the window and the hotkeys settle before reading the whole library.
      firstTimer = setTimeout(() => {
        firstTimer = null;
        void check();
      }, AUTO_BACKUP_START_DELAY_MS);
      firstTimer.unref();
      timer = setInterval(() => void check(), AUTO_BACKUP_CHECK_MS);
      timer.unref();
    },
    stop() {
      if (firstTimer) clearTimeout(firstTimer);
      if (timer) clearInterval(timer);
      firstTimer = null;
      timer = null;
    },
  };
}
