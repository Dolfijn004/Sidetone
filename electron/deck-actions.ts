/**
 * What a press on the deck does. Kept apart from the hardware and from
 * Electron, so both can be tested on their own.
 *
 * Every control can carry a sound: a screen key, a side key and an encoder
 * press. A control with no sound keeps its normal job (turning the page,
 * stopping everything, the volume). A 15-key deck has no side keys and no
 * encoders, so its keys only ever play the sound on them.
 *
 * The screen keys sit on pages, the way the vendor app had them: each page has
 * its own name and its own set of keys. A few keys of every page are the
 * navigation bar (see `deck-nav.ts`): the page before, the page after and back.
 * The bar sits in the same place on every page, so a user always finds it.
 *
 * A key can also hold a folder. Pressing it opens the folder, so its sounds
 * take the place of the page for a while; back closes it again. A folder holds
 * sounds and never another folder.
 *
 * A key can hold one of the bar's jobs instead: the page before, the page after
 * or back, placed by hand. Such a key keeps `nav:<job>`. The automatic bar gives
 * that job up, so no job sits on two keys and no press does two things.
 *
 * A press and a release are separate actions: the window needs the release to
 * stop repeating while a control stays down.
 */
import {
  navJobOf,
  navPlan,
  navRef,
  withoutJobs,
  type DeckNavJob,
  type DeckNavPlan,
  type NavModel,
} from './deck-nav.js';
import { SLOT_COUNT, type DeckInput } from './deck-protocol.js';

// The value encodings of a key live with the bar and the folder list, so the
// deck layer, the page and the tests all read a key the same way.
export { NAV_PREFIX, navJobOf, navRef } from './deck-nav.js';

export type DeckVolumeTarget = 'sounds' | 'master';

export type DeckControlKind = 'key' | 'side' | 'encoder';

export type DeckAction =
  | { type: 'press'; control: string; soundId: string }
  | { type: 'release'; control: string }
  | { type: 'stopAll' }
  | { type: 'page'; delta: number }
  | { type: 'nav'; job: DeckNavJob }
  | { type: 'folder'; folder: string }
  | { type: 'volume'; target: DeckVolumeTarget; delta: number }
  | { type: 'mute'; target: DeckVolumeTarget }
  | { type: 'select'; slot: number };

/** How many controls of each kind the connected model has. */
export type DeckCounts = {
  /** Screen keys: the keys that show a picture, navigation bar included. */
  keys: number;
  side: number;
  encoders: number;
};

/** The Ajazz layout, for a state file that was written before a model was known. */
export const DEFAULT_COUNTS: DeckCounts = { keys: 6, side: 3, encoders: 3 };

/** One page of screen keys, with the name the user gave it. */
export type DeckPage = {
  /** Shown on the Deck page and in the deck report. Never empty. */
  name: string;
  /** A sound id, a `folder:<id>` reference, or `''` for a free key. Always SLOT_COUNT long. */
  keys: string[];
};

/** One folder of sounds. A folder holds sounds, never another folder. */
export type DeckFolder = {
  id: string;
  /** Shown on the deck and on the Deck page. Never empty. */
  name: string;
  /** Sound id per key of the folder, or `''`. Always SLOT_COUNT long. */
  sounds: string[];
};

export type DeckState = {
  version: number;
  /** The user switched the deck on for Sidetone. */
  enabled: boolean;
  /** At least one page; the first one holds what a file without pages had. */
  pages: DeckPage[];
  /** The page that is on the deck right now. */
  page: number;
  /** Every folder of the board, in the order the user made them. */
  folders: DeckFolder[];
  /** The folder that is open on the deck, or `''` for the page itself. */
  openFolder: string;
  /** Sound id per side key (up, home, down), or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  /** The slot the middle encoder and the side keys point at. */
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

/** What a profile keeps of the board: its pages, its folders and where it was. */
export type DeckProfile = {
  page: number;
  pages: DeckPage[];
  folders: DeckFolder[];
  openFolder: string;
};

export const DECK_STATE_VERSION = 6;
export const SIDE_COUNT = 3;
export const ENCODER_COUNT = 3;
export const DECK_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;
/** A board with more pages than this is not a board any more. */
export const MAX_PAGES = 32;
/** A board with more folders than this is a list, not a board. */
export const MAX_FOLDERS = 64;
/** The longest page name a key can show without cutting it. */
export const MAX_PAGE_NAME = 40;
/** The longest folder name that still fits a key. */
export const MAX_FOLDER_NAME = 24;
/** A key that holds a folder keeps this in front of the folder's id. */
export const FOLDER_PREFIX = 'folder:';

const CONTROL_COUNT: Record<DeckControlKind, number> = {
  key: SLOT_COUNT,
  side: SIDE_COUNT,
  encoder: ENCODER_COUNT,
};

function blanks(count: number): string[] {
  return Array.from({ length: count }, () => '');
}

/** `Page 1`, `Page 2`, … for a page that has no name yet. */
export function defaultPageName(index: number): string {
  return `Page ${index + 1}`;
}

/** `Folder 1`, `Folder 2`, … for a folder that has no name yet. */
export function defaultFolderName(index: number): string {
  return `Folder ${index + 1}`;
}

/** A repeat tempo from the file or from the page, kept in a usable range. */
export function clampRepeatMs(value: unknown): number {
  const ms = Math.trunc(Number(value));
  if (!Number.isFinite(ms)) return DECK_REPEAT_MS;
  return Math.min(MAX_REPEAT_MS, Math.max(MIN_REPEAT_MS, ms));
}

function readList(value: unknown, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const entry = Array.isArray(value) ? value[index] : undefined;
    return typeof entry === 'string' ? entry.trim() : '';
  });
}

export function cleanPageName(value: unknown, fallback: string): string {
  const name = typeof value === 'string' ? value.trim().slice(0, MAX_PAGE_NAME) : '';
  return name || fallback;
}

export function cleanFolderName(value: unknown, fallback: string): string {
  const name = typeof value === 'string' ? value.trim().slice(0, MAX_FOLDER_NAME) : '';
  return name || fallback;
}

/** One page from a file or from the page: a name and its keys, never short. */
export function normalizePage(value: unknown, index: number): DeckPage {
  const page = (value ?? {}) as Partial<DeckPage>;
  return {
    name: cleanPageName(page.name, defaultPageName(index)),
    keys: readList(page.keys, SLOT_COUNT),
  };
}

/** One folder from a file or from the page: an id, a name and its sounds. */
export function normalizeFolder(value: unknown, index: number, used: Set<string>): DeckFolder {
  const folder = (value ?? {}) as Partial<DeckFolder>;
  let id = typeof folder.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(folder.id) ? folder.id : '';
  if (!id || used.has(id)) id = `folder-${index + 1}`;
  for (let suffix = 2; used.has(id); suffix += 1) id = `folder-${index + 1}-${suffix}`;
  used.add(id);
  return {
    id,
    name: cleanFolderName(folder.name, defaultFolderName(index)),
    // A folder holds sounds: a folder reference inside one is dropped.
    sounds: readList(folder.sounds, SLOT_COUNT).map((entry) => (folderIdOf(entry) ? '' : entry)),
  };
}

export function normalizeFolders(value: unknown): DeckFolder[] {
  const raw = Array.isArray(value) ? value.slice(0, MAX_FOLDERS) : [];
  const used = new Set<string>();
  return raw.map((entry, index) => normalizeFolder(entry, index, used));
}

export function defaultDeckState(): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    pages: [normalizePage({}, 0)],
    page: 0,
    folders: [],
    openFolder: '',
    side: blanks(SIDE_COUNT),
    encoders: blanks(ENCODER_COUNT),
    selected: 0,
    repeatMs: DECK_REPEAT_MS,
  };
}

/**
 * Never trusts the file: a broken, older or hand-edited deck.json still gives
 * every control, at least one page and only folders that exist. A version 3
 * file kept its keys in `slots`; those become the keys of the first page.
 */
export function normalizeDeckState(input: unknown): DeckState {
  const value = (input ?? {}) as Partial<DeckState> & { slots?: unknown };
  const selected = Math.trunc(Number(value.selected));
  const raw = Array.isArray(value.pages) ? value.pages.slice(0, MAX_PAGES) : [];
  const pages = raw.map((page, index) => normalizePage(page, index));
  if (!pages.length) pages.push(normalizePage({ keys: value.slots }, 0));
  const folders = normalizeFolders(value.folders);
  const open = typeof value.openFolder === 'string' ? value.openFolder : '';
  const page = Math.trunc(Number(value.page));
  return {
    version: DECK_STATE_VERSION,
    enabled: value.enabled === true,
    pages,
    page: Number.isFinite(page) ? Math.min(pages.length - 1, Math.max(0, page)) : 0,
    folders,
    openFolder: folders.some((folder) => folder.id === open) ? open : '',
    side: readList(value.side, SIDE_COUNT),
    encoders: readList(value.encoders, ENCODER_COUNT),
    selected: Number.isFinite(selected) ? Math.min(SLOT_COUNT - 1, Math.max(0, selected)) : 0,
    repeatMs: clampRepeatMs(value.repeatMs),
  };
}

export function isControlKind(value: unknown): value is DeckControlKind {
  return value === 'key' || value === 'side' || value === 'encoder';
}

export function controlCount(kind: DeckControlKind): number {
  return CONTROL_COUNT[kind];
}

/** The page that is on the deck right now. */
export function currentPage(state: DeckState): DeckPage {
  return state.pages[state.page] ?? state.pages[0];
}

/** The keys of the visible page, in one list. */
export function pageKeys(state: DeckState): string[] {
  return currentPage(state).keys;
}

// ------------------------------------------------------------------- folders

/** The reference a key keeps to a folder, or `''`. */
export function folderRef(id: string): string {
  return id ? `${FOLDER_PREFIX}${id}` : '';
}

/** The folder id inside a key's value, or `''` when it holds a sound. */
export function folderIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith(FOLDER_PREFIX)) return '';
  const id = value.slice(FOLDER_PREFIX.length);
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}

export function isFolderRef(value: unknown): boolean {
  return Boolean(folderIdOf(value));
}

export function folderById(state: DeckState, id: string): DeckFolder | null {
  if (!id) return null;
  return state.folders.find((folder) => folder.id === id) ?? null;
}

/** The folder that is open on the deck, or null when a page is shown. */
export function openFolderOf(state: DeckState): DeckFolder | null {
  return folderById(state, state.openFolder);
}

/**
 * The keys the deck shows right now: the sounds of the open folder, or the keys
 * of the page. Both are SLOT_COUNT long, so a slot number never moves.
 */
export function visibleKeys(state: DeckState): string[] {
  const folder = openFolderOf(state);
  if (!folder) return pageKeys(state);
  return Array.from({ length: SLOT_COUNT }, (_, index) => folder.sounds[index] ?? '');
}

/** What one key of the deck holds right now: a sound, a folder, or nothing. */
export function keyValue(state: DeckState, index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= SLOT_COUNT) return '';
  return visibleKeys(state)[index] ?? '';
}

/** A new folder at the end of the list, with room for a sound on every key. */
export function addFolder(state: DeckState, name = ''): DeckState {
  if (state.folders.length >= MAX_FOLDERS) return state;
  const used = new Set(state.folders.map((folder) => folder.id));
  const folder = normalizeFolder({ name }, state.folders.length, used);
  return { ...state, folders: [...state.folders, folder] };
}

export function renameFolder(state: DeckState, id: string, name: string): DeckState {
  const folder = folderById(state, id);
  if (!folder) return state;
  const next = cleanFolderName(name, folder.name);
  if (next === folder.name) return state;
  return {
    ...state,
    folders: state.folders.map((entry) => (entry.id === id ? { ...entry, name: next } : entry)),
  };
}

/**
 * A folder goes away; its sounds stay in the library. Every key that pointed at
 * it becomes free again, so the same sound can be placed somewhere else.
 */
export function removeFolder(state: DeckState, id: string): DeckState {
  if (!folderById(state, id)) return state;
  const pages = state.pages.map((page) => ({
    ...page,
    keys: page.keys.map((key) => (folderIdOf(key) === id ? '' : key)),
  }));
  return {
    ...state,
    folders: state.folders.filter((folder) => folder.id !== id),
    pages,
    openFolder: state.openFolder === id ? '' : state.openFolder,
  };
}

/** Opens a folder, so its sounds take the place of the page until back. */
export function openFolder(state: DeckState, id: string): DeckState {
  if (!folderById(state, id) || state.openFolder === id) return state;
  return { ...state, openFolder: id };
}

/** Back to the page the folder was opened from. */
export function closeFolder(state: DeckState): DeckState {
  if (!state.openFolder) return state;
  return { ...state, openFolder: '' };
}

/** Puts a folder on one key of the page, so the deck can open it. */
export function placeFolder(state: DeckState, id: string, slot: number): DeckState {
  if (!folderById(state, id)) return state;
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return state;
  const pages = [...state.pages];
  const keys = [...pages[state.page].keys];
  keys[slot] = folderRef(id);
  pages[state.page] = { ...pages[state.page], keys };
  return { ...state, pages };
}

/** The first key of the page with nothing on it, or -1 when the page is full. */
export function firstFreeKey(state: DeckState, limit = SLOT_COUNT): number {
  const keys = pageKeys(state);
  const end = Math.min(SLOT_COUNT, Math.max(0, limit));
  for (let index = 0; index < end; index += 1) {
    if (!keys[index]) return index;
  }
  return -1;
}

// ------------------------------------------------------------------ controls

export function controlSound(state: DeckState, kind: DeckControlKind, index: number): string {
  if (!isControlKind(kind)) return '';
  if (!Number.isInteger(index) || index < 0 || index >= CONTROL_COUNT[kind]) return '';
  if (kind === 'key') {
    const value = keyValue(state, index);
    // A folder and a navigation job are both "not a sound".
    return folderIdOf(value) || navJobOf(value) ? '' : value;
  }
  return state[kind === 'side' ? 'side' : 'encoders'][index] ?? '';
}

/**
 * One control's sound, as a new state. An unknown control changes nothing.
 * A screen key writes to what the deck shows: the open folder, or the page that
 * is on the deck. A folder reference only lands on a page key.
 */
export function setControlSound(
  state: DeckState,
  kind: DeckControlKind,
  index: number,
  soundId: string,
): DeckState {
  if (!isControlKind(kind)) return state;
  if (!Number.isInteger(index) || index < 0 || index >= CONTROL_COUNT[kind]) return state;
  const id = typeof soundId === 'string' ? soundId.trim() : '';
  const navJob = navJobOf(id);
  if (navJob) {
    // A navigation job sits on a screen key of the page. A folder holds sounds
    // only, and a side key or an encoder already has its own job.
    if (kind !== 'key' || state.openFolder) return state;
    const pages = [...state.pages];
    const keys = pages[state.page].keys.map((key) => (navJobOf(key) === navJob ? '' : key));
    keys[index] = navRef(navJob);
    pages[state.page] = { ...pages[state.page], keys };
    return { ...state, pages };
  }
  const folderId = folderIdOf(id);
  if (folderId && !folderById(state, folderId)) return state;
  if (kind === 'key') {
    const open = openFolderOf(state);
    if (open) {
      // A folder holds sounds and never another folder.
      if (folderId) return state;
      const sounds = [...open.sounds];
      sounds[index] = id;
      return {
        ...state,
        folders: state.folders.map((folder) =>
          folder.id === open.id ? { ...folder, sounds } : folder,
        ),
      };
    }
    const pages = [...state.pages];
    const keys = [...pages[state.page].keys];
    keys[index] = id;
    pages[state.page] = { ...pages[state.page], keys };
    return { ...state, pages };
  }
  if (folderId) return state;
  const field = kind === 'side' ? 'side' : 'encoders';
  const list = [...state[field]];
  list[index] = id;
  return { ...state, [field]: list };
}

export function slotSound(state: DeckState, slot: number): string {
  const value = keyValue(state, slot);
  return folderIdOf(value) ? '' : value;
}

function wrapSlot(slot: number, count = DEFAULT_COUNTS.keys): number {
  const size = Math.max(1, count);
  return ((slot % size) + size) % size;
}

export function nextSlot(slot: number, delta: number, count = DEFAULT_COUNTS.keys): number {
  return wrapSlot(slot + delta, count);
}

// --------------------------------------------------------------------- pages

/** A page index that exists, whatever was asked for. */
export function pageIndex(state: DeckState, index: number): number {
  const asked = Math.trunc(Number(index));
  if (!Number.isFinite(asked)) return state.page;
  return Math.min(state.pages.length - 1, Math.max(0, asked));
}

export function selectPage(state: DeckState, index: number): DeckState {
  const next = pageIndex(state, index);
  if (next === state.page && !state.openFolder) return state;
  return { ...state, page: next, openFolder: '' };
}

/**
 * Scrolling through the pages: one page forward or back, and around at the
 * ends, the way the vendor app's page key walked through its pages.
 */
export function turnPage(state: DeckState, delta: number): DeckState {
  const step = Math.trunc(Number(delta));
  if (!Number.isFinite(step) || step === 0) return state;
  const count = state.pages.length;
  if (count < 2) return state;
  const next = (((state.page + step) % count) + count) % count;
  if (next === state.page) return state;
  return { ...state, page: next, openFolder: '' };
}

/** Every page turn also leaves a folder: a page is never shown behind one. */
export function goFirstPage(state: DeckState): DeckState {
  if (state.page === 0 && !state.openFolder) return state;
  return { ...state, page: 0, openFolder: '' };
}

export function renamePage(state: DeckState, index: number, name: string): DeckState {
  const at = pageIndex(state, index);
  const next = cleanPageName(name, defaultPageName(at));
  if (state.pages[at].name === next) return state;
  const pages = [...state.pages];
  pages[at] = { ...pages[at], name: next };
  return { ...state, pages };
}

/** One more empty page, right after the visible one, with the deck on it. */
export function addPage(state: DeckState, name = ''): DeckState {
  if (state.pages.length >= MAX_PAGES) return state;
  const pages = [...state.pages];
  const at = state.page + 1;
  pages.splice(at, 0, normalizePage({ name }, at));
  return { ...state, pages, page: at, openFolder: '' };
}

/** A page goes away; the board always keeps one. */
export function removePage(state: DeckState, index: number): DeckState {
  if (state.pages.length < 2) return state;
  const at = pageIndex(state, index);
  const pages = state.pages.filter((_, position) => position !== at);
  return { ...state, pages, page: Math.min(at, pages.length - 1), openFolder: '' };
}

// -------------------------------------------------------------- navigation

/** One navigation job a user put on a screen key of the visible page. */
export type ManualNavKey = { job: DeckNavJob; index: number };

/**
 * The jobs the user placed by hand on the page that is on the deck, in key
 * order. Inside a folder there are none: a folder holds sounds only.
 */
export function manualNavKeys(state: DeckState): ManualNavKey[] {
  if (state.openFolder) return [];
  const keys = pageKeys(state);
  const found: ManualNavKey[] = [];
  for (let index = 0; index < keys.length; index += 1) {
    const job = navJobOf(keys[index]);
    if (job) found.push({ job, index });
  }
  return found;
}

/**
 * The bar for the page that is on the deck. A job the user placed by hand takes
 * its place out of the automatic bar; the other jobs keep theirs, so the bar
 * never moves under the user's fingers more than it has to. Inside a folder the
 * automatic bar is whole again, because back has to be able to close it.
 */
export function navPlanFor(state: DeckState, model: NavModel): DeckNavPlan {
  const auto = navPlan(model);
  if (state.openFolder) return auto;
  const displays = Math.max(0, Math.trunc(model.displays));
  const jobs = manualNavKeys(state)
    .filter((key) => key.index < displays)
    .map((key) => key.job);
  if (!jobs.length) return auto;
  return withoutJobs(auto, jobs);
}

export type NavOutcome = {
  state: DeckState;
  /** Back on the first page has nothing left to go back to: it stops all. */
  stopAll: boolean;
};

/**
 * One press of the navigation bar.
 *
 * Back leaves the folder first, then goes to the first page, and stops every
 * sound when there is nothing left. The page keys close a folder too, so a
 * deck whose bar only has two keys can still leave a folder.
 */
export function navigate(state: DeckState, job: DeckNavJob): NavOutcome {
  const asked: DeckNavJob = job === 'prev' || job === 'next' ? job : 'back';
  if (state.openFolder) return { state: closeFolder(state), stopAll: false };
  if (asked === 'next') return { state: turnPage(state, 1), stopAll: false };
  if (asked === 'prev') return { state: turnPage(state, -1), stopAll: false };
  if (state.page > 0) return { state: goFirstPage(state), stopAll: false };
  return { state, stopAll: true };
}

/** A stable name for one control, so a release finds its own hold again. */
export function controlName(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

/**
 * The layout, in one place:
 *
 *   navigation bar  the page before, back, the page after (see `deck-nav.ts`)
 *   screen key      the sound on that key of the visible page or folder, and
 *                   stop it on the next press; a folder opens
 *   side key        its sound, or its job from the bar
 *   encoder 1 twist  sounds volume
 *   encoder 1 press  its sound, or mute the sounds volume
 *   encoder 2 twist  point at the next or previous slot
 *   encoder 2 press  its sound, or play or stop the slot it points at
 *   encoder 3 twist  master volume
 *   encoder 3 press  its sound, or mute the master volume
 *
 * A 15-key deck has only screen keys, so each key outside the bar plays its own
 * sound and does nothing else when it has none.
 *
 * A control with a sound sends a press and a release; the window repeats the
 * sound while the control stays down and stops it on the next press.
 */
export function actionForInput(
  input: DeckInput,
  state: DeckState,
  counts: DeckCounts = DEFAULT_COUNTS,
): DeckAction | null {
  const screens = Math.max(0, Math.trunc(counts.keys));
  // A job placed by hand takes its place out of the automatic bar, so one press
  // never does two things.
  const plan = navPlanFor(state, { displays: screens, side: counts.side });

  if (input.type === 'key') {
    if (input.index < screens) {
      const nav = plan.keys.find((key) => key.kind === 'key' && key.index === input.index);
      if (nav) return input.down ? { type: 'nav', job: nav.job } : null;
      const value = keyValue(state, input.index);
      // A key the user gave a navigation job to does that job, wherever it sits.
      const navJob = navJobOf(value);
      if (navJob) return input.down ? { type: 'nav', job: navJob } : null;
      const folder = folderIdOf(value);
      if (folder) return input.down && folderById(state, folder) ? { type: 'folder', folder } : null;
      if (!value) return null;
      return input.down
        ? { type: 'press', control: controlName('key', input.index), soundId: value }
        : { type: 'release', control: controlName('key', input.index) };
    }

    // Side keys: a sound wins, otherwise the bar has a job for them.
    const index = input.index - screens;
    const soundId = controlSound(state, 'side', index);
    if (soundId) {
      return input.down
        ? { type: 'press', control: controlName('side', index), soundId }
        : { type: 'release', control: controlName('side', index) };
    }
    const nav = plan.keys.find((key) => key.kind === 'side' && key.index === index);
    if (nav) return input.down ? { type: 'nav', job: nav.job } : null;
    return null;
  }

  if (input.type === 'encoderTwist') {
    if (input.index === 0) return { type: 'volume', target: 'sounds', delta: input.delta };
    if (input.index === 1) {
      return { type: 'select', slot: nextSlot(state.selected, input.delta, plan.soundKeys) };
    }
    if (input.index === 2) return { type: 'volume', target: 'master', delta: input.delta };
    return null;
  }

  // The middle encoder falls back to the slot it points at.
  const pointed = input.index === 1 ? keyValue(state, state.selected) : '';
  const pointedFolder = folderIdOf(pointed);
  const fallback = pointedFolder ? '' : pointed;
  const soundId = controlSound(state, 'encoder', input.index) || fallback;
  if (!input.down) {
    return soundId ? { type: 'release', control: controlName('encoder', input.index) } : null;
  }
  if (soundId) return { type: 'press', control: controlName('encoder', input.index), soundId };
  if (pointedFolder && input.index === 1) return { type: 'folder', folder: pointedFolder };
  if (input.index === 0) return { type: 'mute', target: 'sounds' };
  if (input.index === 2) return { type: 'mute', target: 'master' };
  return null;
}

// ------------------------------------------------------------------ profile

/** What a profile keeps of the board, so pages and folders travel with it. */
export function deckProfile(state: DeckState): DeckProfile {
  return {
    page: state.page,
    pages: state.pages.map((page) => ({ name: page.name, keys: [...page.keys] })),
    folders: state.folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      sounds: [...folder.sounds],
    })),
    openFolder: state.openFolder,
  };
}

/** A board from a profile file, read as strictly as deck.json itself. */
export function normalizeDeckProfile(value: unknown): DeckProfile | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<DeckProfile>;
  if (!Array.isArray(raw.pages) || !raw.pages.length) return null;
  const state = normalizeDeckState({
    pages: raw.pages,
    folders: raw.folders,
    openFolder: raw.openFolder,
    page: raw.page,
  });
  return deckProfile(state);
}
