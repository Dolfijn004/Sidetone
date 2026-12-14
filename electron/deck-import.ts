/**
 * Read a soundboard out of the vendor app's own files, so a user can bring a
 * board they already had into Sidetone.
 *
 * The Stream Dock app keeps one folder per plugin and one folder per profile:
 *
 *   %APPDATA%\HotSpot\StreamDock\plugins\<plugin>.sdPlugin\sounds.json
 *   %APPDATA%\HotSpot\StreamDock\profiles\<profile>.sdProfile\manifest.json
 *   %APPDATA%\HotSpot\StreamDock\profiles\<profile>.sdProfile\profiles\<page>.sdProfile\manifest.json
 *
 * A profile lists its pages in order; every page has an `Actions` map keyed by
 * `"column,row"`, and a sound action keeps the sound id in `Settings.sound`.
 * The plugin's `sounds.json` says what that id is called and which file it
 * plays.
 *
 * Nothing here throws when those files are absent: a user who never installed
 * the vendor app gets `ok: false` with a readable reason, and Sidetone keeps its
 * own, empty board.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export type VendorSound = {
  /** The id the vendor app used, for example `taco`. */
  id: string;
  /** The name the key showed. */
  label: string;
  /** The colour the vendor app drew behind the name, or ''. */
  color: string;
  /** The file, relative to the plugin folder, for example `sounds/taco.wav`. */
  file: string;
  /** The same file as an absolute path. */
  path: string;
};

export type VendorPage = {
  /** The page name from the vendor profile, or `Page 3` when it had none. */
  name: string;
  /** Sound id per screen key, six of them; `''` for a key that played nothing. */
  keys: string[];
};

export type VendorBoard = {
  ok: boolean;
  /** Why there is no board, in one sentence the page can show. */
  reason: string;
  /** The profile folder the board came from. */
  profile: string;
  /** The plugin folder that holds the sounds. */
  plugin: string;
  pages: VendorPage[];
  /** Every sound the pages use, in page order, with the file it needs. */
  sounds: VendorSound[];
  /** Sounds the pages use whose file is not on this PC. */
  missing: { id: string; label: string; file: string }[];
};

/** Where the vendor app keeps its data, per platform. */
export type VendorRoots = { plugins: string; profiles: string };

const EMPTY: VendorBoard = {
  ok: false,
  reason: 'No Stream Dock board was found on this PC.',
  profile: '',
  plugin: '',
  pages: [],
  sounds: [],
  missing: [],
};

/** How many screen keys one row of the vendor grid holds. */
const GRID_COLUMNS = 3;
/** How many rows of screen keys the vendor profile had. */
const GRID_ROWS = 2;
const KEY_SLOTS = GRID_COLUMNS * GRID_ROWS;

export function vendorRoots(base: string): VendorRoots {
  return {
    plugins: path.join(base, 'plugins'),
    profiles: path.join(base, 'profiles'),
  };
}

/** The vendor data folder for this platform, or '' when the app is not here. */
export function defaultVendorBase(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32') {
    const appData = env.APPDATA ?? '';
    return appData ? path.join(appData, 'HotSpot', 'StreamDock') : '';
  }
  if (process.platform === 'darwin') {
    const home = env.HOME ?? '';
    return home ? path.join(home, 'Library', 'Application Support', 'HotSpot', 'StreamDock') : '';
  }
  const config = env.XDG_CONFIG_HOME || (env.HOME ? path.join(env.HOME, '.config') : '');
  return config ? path.join(config, 'HotSpot', 'StreamDock') : '';
}

/** A JSON file the vendor app wrote: it may carry a BOM, and it may be broken. */
function readJson(file: string): Record<string, unknown> | null {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function listDirs(dir: string, suffix: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.toLowerCase().endsWith(suffix))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The plugin folder that an action id belongs to: `a.b.c.sound` → `a.b.c.sdPlugin`. */
export function pluginIdOf(uuid: string): string {
  const parts = String(uuid).split('.');
  if (parts.length < 2) return '';
  return `${parts.slice(0, -1).join('.')}.sdPlugin`;
}

/**
 * The screen key a vendor grid position belongs to, or -1 for a control that is
 * not a screen key (the side keys and the knobs sit in the same grid).
 */
export function slotForPosition(position: string): number {
  const [left, right] = String(position).split(',');
  const column = Number(left);
  const row = Number(right);
  if (!Number.isInteger(column) || !Number.isInteger(row)) return -1;
  if (column < 0 || column >= GRID_COLUMNS || row < 0 || row >= GRID_ROWS) return -1;
  return row * GRID_COLUMNS + column;
}

type PageActions = { name: string; keys: string[] }[];

/** The pages of one vendor profile, in its own order, with their sound ids. */
function readProfilePages(profileDir: string): PageActions {
  const top = readJson(path.join(profileDir, 'manifest.json'));
  if (!top) return [];
  const list = (top.Pages ?? {}) as { Pages?: unknown };
  const order = Array.isArray(list.Pages) ? list.Pages.map(String) : [];
  // Page one of the vendor app lives in the profile itself, the others in a
  // folder of their own; that is why the first entry of the list is the profile.
  const folderName = path.basename(profileDir);
  const pages: PageActions = [];
  order.forEach((entry, index) => {
    const manifest =
      entry === folderName
        ? top
        : readJson(path.join(profileDir, 'profiles', entry, 'manifest.json'));
    if (!manifest) return;
    const keys = Array.from({ length: KEY_SLOTS }, () => '');
    const actions = (manifest.Actions ?? {}) as Record<string, unknown>;
    for (const [position, raw] of Object.entries(actions)) {
      const slot = slotForPosition(position);
      if (slot < 0) continue;
      const action = (raw ?? {}) as { Settings?: { sound?: unknown } };
      const sound = action.Settings?.sound;
      // `stop` and `beep` are not clips: the first stops the board, the second
      // is the censor tone the plugin makes itself. Only real clips come over.
      if (typeof sound !== 'string' || !sound || sound === 'stop' || sound === 'beep') continue;
      keys[slot] = sound;
    }
    // The name of the profile itself is not the name of its first page; only a
    // page folder carries a page name.
    const rawName =
      entry !== folderName && typeof manifest.Name === 'string' ? manifest.Name.trim() : '';
    pages.push({ name: rawName || `Page ${index + 1}`, keys });
  });
  return pages;
}

function soundCount(pages: PageActions): number {
  return pages.reduce(
    (total, page) => total + page.keys.filter((id) => id !== '').length,
    0,
  );
}

/** The first action id in a profile, so its plugin folder can be found. */
function firstActionId(profileDir: string): string {
  const top = readJson(path.join(profileDir, 'manifest.json'));
  if (!top) return '';
  const list = (top.Pages ?? {}) as { Pages?: unknown };
  const order = Array.isArray(list.Pages) ? list.Pages.map(String) : [];
  const folderName = path.basename(profileDir);
  for (const entry of order) {
    const manifest =
      entry === folderName
        ? top
        : readJson(path.join(profileDir, 'profiles', entry, 'manifest.json'));
    if (!manifest) continue;
    const actions = (manifest.Actions ?? {}) as Record<string, unknown>;
    for (const raw of Object.values(actions)) {
      const action = (raw ?? {}) as { UUID?: unknown; Settings?: { sound?: unknown } };
      if (typeof action.Settings?.sound !== 'string') continue;
      if (!action.Settings.sound || action.Settings.sound === 'stop') continue;
      if (typeof action.UUID === 'string' && action.UUID) return action.UUID;
    }
  }
  return '';
}

/** The audio a clip may be stored as when `sounds.json` names a `.wav`. */
const AUDIO_EXT = ['.wav', '.mp3', '.m4a', '.ogg', '.flac'];

/**
 * The file a clip really sits in. A board that was rebuilt or moved may keep the
 * same clip as an MP3, so the same name with another audio extension counts too.
 */
function clipFile(pluginDir: string, relative: string): string {
  const exact = path.join(pluginDir, relative);
  if (fs.existsSync(exact)) return relative;
  const base = relative.replace(/\.[^./]+$/, '');
  for (const ext of AUDIO_EXT) {
    const candidate = `${base}${ext}`;
    if (fs.existsSync(path.join(pluginDir, candidate))) return candidate;
  }
  return '';
}

/** What `sounds.json` says about every clip: its name, colour and file. */
function readSoundsJson(pluginDir: string): Record<string, { label: string; color: string; file: string }> {
  const json = readJson(path.join(pluginDir, 'sounds.json'));
  const out: Record<string, { label: string; color: string; file: string }> = {};
  if (!json) return out;
  for (const [id, raw] of Object.entries(json)) {
    const entry = (raw ?? {}) as { label?: unknown; color?: unknown; file?: unknown };
    if (typeof entry.file !== 'string' || !entry.file) continue;
    out[id] = {
      label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : id,
      color: typeof entry.color === 'string' ? entry.color : '',
      file: entry.file.replace(/\\/g, '/'),
    };
  }
  return out;
}

/**
 * The board in the vendor app on this PC, or a reason why there is none.
 * `roots` is handed in by a test; the app uses `vendorRoots(defaultVendorBase())`.
 */
export function readVendorBoard(roots: VendorRoots): VendorBoard {
  const profileNames = listDirs(roots.profiles, '.sdprofile');
  if (!profileNames.length) return { ...EMPTY, reason: 'The Stream Dock app has no profiles on this PC.' };

  let best: { dir: string; pages: PageActions; uuid: string } | null = null;
  for (const name of profileNames) {
    const dir = path.join(roots.profiles, name);
    const pages = readProfilePages(dir);
    const count = soundCount(pages);
    if (!count) continue;
    if (best && count <= soundCount(best.pages)) continue;
    best = { dir, pages, uuid: firstActionId(dir) };
  }
  if (!best) {
    return {
      ...EMPTY,
      reason: 'The Stream Dock profiles on this PC have no soundboard page.',
    };
  }

  const pluginId = pluginIdOf(best.uuid);
  const pluginDir = pluginId ? path.join(roots.plugins, pluginId) : '';
  if (!pluginDir || !fs.existsSync(pluginDir)) {
    return {
      ...EMPTY,
      profile: best.dir,
      reason: `The plugin that played these sounds is gone (${pluginId || 'unknown plugin'}).`,
    };
  }

  const catalog = readSoundsJson(pluginDir);
  const sounds: VendorSound[] = [];
  const missing: { id: string; label: string; file: string }[] = [];
  const seen = new Set<string>();
  for (const page of best.pages) {
    for (const id of page.keys) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const entry = catalog[id];
      if (!entry) {
        missing.push({ id, label: id, file: '' });
        continue;
      }
      const found = clipFile(pluginDir, entry.file);
      if (!found) {
        missing.push({ id, label: entry.label, file: entry.file });
        continue;
      }
      sounds.push({
        id,
        label: entry.label,
        color: entry.color,
        file: found,
        path: path.join(pluginDir, found),
      });
    }
  }

  return {
    ok: true,
    reason: '',
    profile: best.dir,
    plugin: pluginDir,
    pages: best.pages,
    sounds,
    missing,
  };
}

/** The board for this PC, with the vendor folder looked up. */
export function readStreamDockBoard(base?: string): VendorBoard {
  const dir = base ?? defaultVendorBase();
  if (!dir) return { ...EMPTY, reason: 'This PC has no Stream Dock data folder.' };
  return readVendorBoard(vendorRoots(dir));
}
