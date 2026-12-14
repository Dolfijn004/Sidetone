import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { normalizeDeckProfile, type DeckProfile } from './deck-actions.js';
import { createZip, MAX_PACK_BYTES, readZip, type PackSound } from './library-pack.js';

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
  sounds: ProfileSound[];
  /** The pages and folders of the deck, so a board travels with the profile. */
  deck?: DeckProfile | null;
};

export type ParsedProfile = {
  manifest: ProfileManifest;
  audio: Map<string, Buffer>;
  /** Sounds whose audio entry is absent from the archive. */
  missingAudio: string[];
  /** Sound names whose hotkey is duplicated, or is already a global hotkey. */
  hotkeyConflicts: string[];
};

type ZipEntry = { name: string; data: Buffer };

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown, fallback: string, max = 200): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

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
  if (!raw || typeof raw !== 'object') return null;
  const sound = raw as Record<string, unknown>;
  const file = text(sound.file, '');
  if (!file || path.basename(file) !== file) return null;
  if (!/\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$/i.test(file)) return null;

  let id = typeof sound.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(sound.id) ? sound.id : '';
  if (!id || usedIds.has(id)) id = randomUUID();
  usedIds.add(id);

  const lufs = finite(sound.lufs, Number.NaN);
  const peak = finite(sound.peak, Number.NaN);
  const trimStart = Math.max(0, Math.min(0.98, finite(sound.trimStart, 0)));
  const trimEnd = Math.max(trimStart + 0.01, Math.min(1, finite(sound.trimEnd, 1)));

  return {
    id,
    file,
    name: text(sound.name, path.basename(file, path.extname(file)), 80),
    emoji: text(sound.emoji, '🔊', 16),
    color: /^#[0-9a-f]{6}$/i.test(text(sound.color, '')) ? text(sound.color, '#7c5cff', 7) : '#7c5cff',
    volume: Math.max(0, Math.min(2, finite(sound.volume, 1))),
    output: sound.output === 'board' || sound.output === 'monitor' ? sound.output : 'both',
    playback: sound.playback === 'restart' || sound.playback === 'exclusive' ? sound.playback : 'overlap',
    toggle: sound.toggle === true,
    collection: cleanCollection(sound.collection),
    hotkey: text(sound.hotkey, '', 100),
    trimStart,
    trimEnd,
    loop: sound.loop === true,
    favorite: sound.favorite === true,
    createdAt: Math.max(0, finite(sound.createdAt, Date.now())),
    order: Math.max(0, Math.floor(finite(sound.order, 0))),
    duration: Math.max(0, finite(sound.duration, 0)),
    plays: Math.max(0, Math.floor(finite(sound.plays, 0))),
    speed: Math.max(0.25, Math.min(4, finite(sound.speed, 1))),
    normalize: sound.normalize === true,
    fadeIn: Math.max(0, Math.min(5000, finite(sound.fadeIn, 0))),
    fadeOut: Math.max(0, Math.min(5000, finite(sound.fadeOut, 0))),
    ...(Number.isFinite(lufs) ? { lufs: Math.max(-70, Math.min(10, lufs)) } : {}),
    ...(Number.isFinite(peak) ? { peak: Math.max(0, Math.min(4, peak)) } : {}),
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
    sounds,
    deck: normalizeDeckProfile(value.deck),
  };
}

export function createProfile(manifest: ProfileManifest, audio: Map<string, Buffer>): Buffer {
  const entries: ZipEntry[] = [
    { name: 'profile.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
  ];
  const included = new Set<string>();
  for (const sound of manifest.sounds) {
    if (included.has(sound.file)) continue;
    const data = audio.get(sound.file);
    if (!data) continue;
    included.add(sound.file);
    entries.push({ name: `sounds/${sound.file}`, data });
  }
  return createZip(entries);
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
  let raw: unknown;
  try {
    raw = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    throw new Error('That profile has an unreadable profile.json.');
  }
  const manifest = readManifest(raw);

  const audio = new Map<string, Buffer>();
  for (const [name, data] of files) {
    if (!name.startsWith('sounds/')) continue;
    const base = name.slice('sounds/'.length);
    if (base.includes('/')) continue;
    audio.set(base, data);
  }

  return {
    manifest,
    audio,
    missingAudio: manifest.sounds.filter((sound) => !audio.has(sound.file)).map((sound) => sound.name),
    hotkeyConflicts: hotkeyConflicts(manifest.sounds, manifest.settings),
  };
}
