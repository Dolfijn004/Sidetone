import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { PROFILE_FORMAT, PROFILE_VERSION, type ProfileManifest, type ProfileSound } from './profile-pack.js';
import { addCoverTo, type CoverIpcContext } from './ipc-library-covers.js';
import { profileSoundFrom } from './ipc-library-shared.js';
import type { DeckController } from './deck.js';
import type { Library } from '../src/shared/helpers.js';
import { libraryTagList } from '../src/shared/tags.js';
import { syncCollectionColors } from '../src/shared/pad-color.js';
import type { ThemeService } from './theme-service.js';
import type { ThemeCssStore } from './theme-css.js';
import { snapshotSnippetsForProfile, snapshotThemesForProfile } from './theme-management.js';

export type ProfileBundle = {
  manifest: ProfileManifest;
  audio: Map<string, Buffer>;
  covers: Map<string, Buffer>;
  missing: number;
};

export type ProfileBundleContext = CoverIpcContext & {
  getLibrary(): Library;
  getDeck(): DeckController | null;
  soundsDir(): string;
  /** Main passes the theme service so custom themes travel in profiles and backups. */
  getThemeService: () => ThemeService | null;
  /** Main passes the shared snippet store so custom CSS and on/off state travel too. */
  getThemeCssStore?: () => ThemeCssStore | null;
};

/**
 * Bundle the whole library, every setting, the collections, the deck pages and
 * the cover art into one profile. Both the manual "Back up profile" button and
 * the automatic backup use this, so the two files hold the same things.
 */
export async function bundleCurrentProfile(
  ctx: ProfileBundleContext,
  exportedAt: string = new Date().toISOString(),
): Promise<ProfileBundle> {
  const audio = new Map<string, Buffer>();
  const covers = new Map<string, Buffer>();
  const sounds: ProfileSound[] = [];
  const library = ctx.getLibrary();
  // The sound list and the deck are read over several awaits: capture both up
  // front so one manifest never mixes two states of the library or the board.
  const snapshot = [...library.sounds];
  // The pages and folders of the deck travel with the profile, so a board
  // comes back on another PC with the same keys, names and folders.
  const deck = ctx.getDeck()?.profile() ?? null;
  // Capture the services once: in safe mode a getter may return null and the
  // profile must then omit themes and snippets instead of writing empty lists.
  const themeService = ctx.getThemeService();
  const cssStore = ctx.getThemeCssStore?.() ?? null;
  const themes = themeService ? await snapshotThemesForProfile(themeService) : null;
  const snippets = cssStore ? await snapshotSnippetsForProfile(cssStore) : null;
  let missing = 0;
  for (const sound of snapshot) {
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
    sounds.push(profileSoundFrom(sound));
  }
  return {
    manifest: {
      format: PROFILE_FORMAT,
      version: PROFILE_VERSION,
      app: 'Sidetone',
      exportedAt,
      settings: library.settings as unknown as Record<string, unknown>,
      collections: [...library.scenes],
      collectionColors: syncCollectionColors(library.scenes, library.collectionColors),
      tags: libraryTagList(library.tags, snapshot),
      sounds,
      deck,
      ...(themes ? { themes } : {}),
      ...(snippets ? { snippets } : {}),
    },
    audio,
    covers,
    missing,
  };
}
