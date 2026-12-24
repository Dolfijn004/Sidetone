import { randomUUID } from 'node:crypto';
import { normalizeDeckProfile, type DeckProfile } from './deck-actions.js';
import { createZip, MAX_PACK_BYTES, readZip, readZipEntryFromFile, type PackSound } from './library-pack.js';
import { COVER_FILE_RE, parsePackedSound } from './sound-fields.js';
import { finite, text } from '../src/shared/helpers.js';
import { libraryTagList } from '../src/shared/tags.js';
import { syncCollectionColors } from '../src/shared/pad-color.js';
import type { ThemeDocumentRecord } from '../src/shared/theme-format.js';
import type { ThemeCssSnippetRecord } from '../src/shared/theme-css.js';
import {
  parseProfileSnippets,
  parseProfileThemes,
  type ProfileThemeIssue,
} from './theme-management.js';

/**
 * A full profile is private to one person: sounds plus every setting, hotkey,
 * collection and favorite. It deliberately uses its own format so a shared
 * `.sbpack` can never replace somebody else's setup.
 */

export const PROFILE_FORMAT = 'soundboard-profile';
export const PROFILE_VERSION = 1;
export const MAX_PROFILE_BYTES = MAX_PACK_BYTES;
export const PROFILE_EXTENSION = 'sbprofile';

export type ProfileSound = PackSound & {
  id: string;
  hotkey: string;
  order: number;
  plays: number;
};

export type ProfileManifest = {
  format: typeof PROFILE_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  settings: Record<string, unknown>;
  collections: string[];
  /** Optional own colour per collection; old profiles have none and fall back to the theme accent. */
  collectionColors: Record<string, string>;
  /** The library tag list, including unused tags; old profiles derive it from sounds. */
  tags: string[];
  sounds: ProfileSound[];
  /** The pages and folders of the deck, so a board travels with the profile. */
  deck?: DeckProfile | null;
  /** Custom themes with their ids; old profiles have no field and keep local themes. */
  themes?: ThemeDocumentRecord[];
  /** Custom CSS snippets with their on/off state; old profiles have no field and keep local snippets. */
  snippets?: ThemeCssSnippetRecord[];
};

export type ParsedProfile = {
  manifest: ProfileManifest;
  audio: Map<string, Buffer>;
  /** Cover art bytes keyed by the cover file name in the manifest. */
  covers: Map<string, Buffer>;
  /** Sounds whose audio entry is absent from the archive. */
  missingAudio: string[];
  /** Sound names whose hotkey is duplicated, or is already a global hotkey. */
  hotkeyConflicts: string[];
  /** True when the profile has a themes field (new profiles), false for old ones. */
  themesPresent: boolean;
  /** Valid themed entries carried by the profile. */
  themes: ThemeDocumentRecord[];
  /** Invalid theme entries that were skipped instead of failing the profile. */
  skippedThemes: ProfileThemeIssue[];
  /** True when the profile has a snippets field (new profiles), false for old ones. */
  snippetsPresent: boolean;
  /** Valid custom CSS snippets carried by the profile, including off snippets. */
  snippets: ThemeCssSnippetRecord[];
  /** Invalid snippet entries that were skipped instead of failing the profile. */
  skippedSnippets: ProfileThemeIssue[];
};

type ZipEntry = { name: string; data: Buffer };

function cleanCollection(value: unknown): string {
  const name = text(value, '', 24);
  if (!name || /^(all|favorites)$/i.test(name)) return '';
  return name;
}

function readSettings(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function readCollections(raw: unknown): string[] {
  const seen = new Set<string>();
  const collections: string[] = [];
  if (!Array.isArray(raw)) return collections;
  for (const entry of raw) {
    const name = cleanCollection(entry);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    collections.push(name);
  }
  return collections;
}

function readSound(raw: unknown, usedIds: Set<string>): ProfileSound | null {
  const parsed = parsePackedSound(raw);
  if (!parsed) return null;
  const sound = raw as Record<string, unknown>;

  let id = typeof sound.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(sound.id) ? sound.id : '';
  if (!id || usedIds.has(id)) id = randomUUID();
  usedIds.add(id);

  return {
    ...parsed,
    id,
    collection: cleanCollection(sound.collection),
    hotkey: text(sound.hotkey, '', 100),
    order: Math.max(0, Math.floor(finite(sound.order, 0))),
    plays: Math.max(0, Math.floor(finite(sound.plays, 0))),
  };
}

type GlobalHotkeySettings = {
  panicHotkey?: unknown;
  showHotkey?: unknown;
  recordHotkey?: unknown;
};

type DedupedGlobalHotkeys = {
  panicHotkey: string;
  showHotkey: string;
  recordHotkey: string;
  cleared: number;
};

/** Global shortcuts always win over a pad's hotkey. Keep this list in one place. */
export function globalHotkeyKeys(settings: GlobalHotkeySettings): string[] {
  return [settings.panicHotkey, settings.showHotkey, settings.recordHotkey]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

/** Keep the first global shortcut and clear later duplicates in registration order. */
export function dedupeGlobalHotkeys(settings: GlobalHotkeySettings): DedupedGlobalHotkeys {
  const seen = new Set<string>();
  let cleared = 0;
  const take = (value: unknown): string => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) return '';
    const key = text.toLowerCase();
    if (seen.has(key)) {
      cleared += 1;
      return '';
    }
    seen.add(key);
    return text;
  };
  return {
    panicHotkey: take(settings.panicHotkey),
    showHotkey: take(settings.showHotkey),
    recordHotkey: take(settings.recordHotkey),
    cleared,
  };
}

function hotkeyConflicts(sounds: ProfileSound[], settings: Record<string, unknown>): string[] {
  const used = new Set<string>();
  const globalKeys = globalHotkeyKeys(settings);
  const conflicts: string[] = [];
  for (const sound of sounds) {
    const key = sound.hotkey.trim().toLowerCase();
    if (!key) continue;
    if (used.has(key) || globalKeys.includes(key)) {
      conflicts.push(sound.name);
      continue;
    }
    used.add(key);
  }
  return conflicts;
}

/** Validate the profile manifest; unknown fields are dropped and numbers are clamped. */
function readManifest(raw: unknown): ProfileManifest {
  const value = (raw ?? {}) as Record<string, unknown>;
  if (value.format !== PROFILE_FORMAT) throw new Error('That file is not a Sidetone profile.');
  const version = finite(value.version, 0);
  if (version > PROFILE_VERSION) {
    throw new Error('That profile was made by a newer version of Sidetone.');
  }
  if (!Array.isArray(value.sounds)) throw new Error('That profile has no sounds list.');

  const settings = readSettings(value.settings);
  const collections = readCollections(value.collections);
  const seenCollections = new Set(collections.map((name) => name.toLowerCase()));
  const sounds: ProfileSound[] = [];
  const usedIds = new Set<string>();
  for (const item of value.sounds) {
    const sound = readSound(item, usedIds);
    if (!sound) continue;
    sounds.push(sound);
    if (sound.collection && !seenCollections.has(sound.collection.toLowerCase())) {
      seenCollections.add(sound.collection.toLowerCase());
      collections.push(sound.collection);
    }
  }

  return {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    app: text(value.app, 'Sidetone', 80),
    exportedAt: text(value.exportedAt, '', 40),
    settings,
    collections,
    collectionColors: syncCollectionColors(
      [...collections, ...sounds.map((sound) => sound.collection).filter(Boolean)],
      value.collectionColors,
    ),
    tags: libraryTagList(value.tags, sounds),
    sounds,
    deck: normalizeDeckProfile(value.deck),
    ...(Object.prototype.hasOwnProperty.call(value, 'themes')
      ? { themes: value.themes as ThemeDocumentRecord[] }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(value, 'snippets')
      ? { snippets: value.snippets as ThemeCssSnippetRecord[] }
      : {}),
  };
}

export function createProfile(
  manifest: ProfileManifest,
  audio: Map<string, Buffer>,
  covers: Map<string, Buffer> = new Map(),
): Buffer {
  const entries: ZipEntry[] = [
    { name: 'profile.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
  ];
  const included = new Set<string>();
  const includedCovers = new Set<string>();
  for (const sound of manifest.sounds) {
    if (!included.has(sound.file)) {
      const data = audio.get(sound.file);
      if (data) {
        included.add(sound.file);
        entries.push({ name: `sounds/${sound.file}`, data });
      }
    }
    if (!sound.cover || includedCovers.has(sound.cover) || !COVER_FILE_RE.test(sound.cover)) continue;
    const cover = covers.get(sound.cover);
    if (!cover) continue;
    includedCovers.add(sound.cover);
    entries.push({ name: `covers/${sound.cover}`, data: cover });
  }
  return createZip(entries);
}

function readManifestBytes(manifestBytes: Buffer): ProfileManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    throw new Error('That profile has an unreadable profile.json.');
  }
  return readManifest(raw);
}

function manifestOrThrow(manifestBytes: Buffer | null, hasLibrary: boolean): ProfileManifest {
  if (!manifestBytes && hasLibrary) {
    throw new Error('That is a shared .sbpack, not a private Sidetone profile. Use Import library instead.');
  }
  if (!manifestBytes) throw new Error('That profile has no profile.json.');
  return readManifestBytes(manifestBytes);
}

/** Read only the manifest of a profile on disk, without loading its audio. */
export async function readProfileManifestFromFile(filePath: string): Promise<ProfileManifest> {
  let manifestBytes: Buffer | null;
  let hasLibrary = false;
  try {
    manifestBytes = await readZipEntryFromFile(filePath, 'profile.json');
    if (!manifestBytes) hasLibrary = (await readZipEntryFromFile(filePath, 'library.json')) !== null;
  } catch {
    throw new Error('That file is not a Sidetone profile.');
  }
  return manifestOrThrow(manifestBytes, hasLibrary);
}

export function parseProfile(buffer: Buffer): ParsedProfile {
  let files: Map<string, Buffer>;
  try {
    files = readZip(buffer);
  } catch {
    throw new Error('That file is not a Sidetone profile.');
  }
  const manifestBytes = files.get('profile.json');
  if (!manifestBytes && files.has('library.json')) {
    throw new Error('That is a shared .sbpack, not a private Sidetone profile. Use Import library instead.');
  }
  if (!manifestBytes) throw new Error('That profile has no profile.json.');
  const manifest = readManifestBytes(manifestBytes);
  const parsedThemes = parseProfileThemes(manifest.themes);
  const parsedSnippets = parseProfileSnippets(manifest.snippets);

  const audio = new Map<string, Buffer>();
  const covers = new Map<string, Buffer>();
  for (const [name, data] of files) {
    if (name.startsWith('sounds/')) {
      const base = name.slice('sounds/'.length);
      if (base.includes('/')) continue;
      audio.set(base, data);
    } else if (name.startsWith('covers/')) {
      const base = name.slice('covers/'.length);
      if (base.includes('/') || !COVER_FILE_RE.test(base)) continue;
      covers.set(base, data);
    }
  }

  return {
    manifest,
    audio,
    covers,
    missingAudio: manifest.sounds.filter((sound) => !audio.has(sound.file)).map((sound) => sound.name),
    hotkeyConflicts: hotkeyConflicts(manifest.sounds, manifest.settings),
    themesPresent: parsedThemes.present,
    themes: parsedThemes.themes,
    skippedThemes: parsedThemes.skipped,
    snippetsPresent: parsedSnippets.present,
    snippets: parsedSnippets.snippets,
    skippedSnippets: parsedSnippets.skipped,
  };
}
