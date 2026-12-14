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
 * its own name and its own set of keys. The two side keys turn the page back and
 * forward, and the middle side key stops every sound (STOP SFX).
 *
 * A press and a release are separate actions: the window needs the release to
 * stop repeating while a control stays down.
 */
import { SLOT_COUNT, type DeckInput } from './deck-protocol.js';

export type DeckVolumeTarget = 'sounds' | 'master';

export type DeckControlKind = 'key' | 'side' | 'encoder';

export type DeckAction =
  | { type: 'press'; control: string; soundId: string }
  | { type: 'release'; control: string }
  | { type: 'stopAll' }
  | { type: 'page'; delta: number }
  | { type: 'volume'; target: DeckVolumeTarget; delta: number }
  | { type: 'mute'; target: DeckVolumeTarget }
  | { type: 'select'; slot: number };

/** How many controls of each kind the connected model has. */
export type DeckCounts = {
  /** Screen keys that take a sound, and the slots that next to each other. */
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
  /** Sound id per screen key, or `''` for a free key. Always SLOT_COUNT long. */
  keys: string[];
};

export type DeckState = {
  version: number;
  /** The user switched the deck on for Sidetone. */
  enabled: boolean;
  /** At least one page; the first one holds what a file without pages had. */
  pages: DeckPage[];
  /** The page that is on the deck right now. */
  page: number;
  /** Sound id per side key (up, home, down), or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  /** The slot the middle encoder and the side keys point at. */
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

export const DECK_STATE_VERSION = 4;
export const SIDE_COUNT = 3;
export const ENCODER_COUNT = 3;
export const DECK_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;
/** A board with more pages than this is not a board any more. */
export const MAX_PAGES = 32;
/** The longest page name a key can show without cutting it. */
export const MAX_PAGE_NAME = 40;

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

/** One page from a file or from the page: a name and its keys, never short. */
export function normalizePage(value: unknown, index: number): DeckPage {
  const page = (value ?? {}) as Partial<DeckPage>;
  return {
    name: cleanPageName(page.name, defaultPageName(index)),
    keys: readList(page.keys, SLOT_COUNT),
  };
}

export function defaultDeckState(): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    pages: [normalizePage({}, 0)],
    page: 0,
    side: blanks(SIDE_COUNT),
    encoders: blanks(ENCODER_COUNT),
    selected: 0,
    repeatMs: DECK_REPEAT_MS,
  };
}

/**
 * Never trusts the file: a broken, older or hand-edited deck.json still gives
 * every control and at least one page. A version 3 file kept its keys in
 * `slots`; those become the keys of the first page.
 */
export function normalizeDeckState(input: unknown): DeckState {
  const value = (input ?? {}) as Partial<DeckState> & { slots?: unknown };
  const selected = Math.trunc(Number(value.selected));
  const raw = Array.isArray(value.pages) ? value.pages.slice(0, MAX_PAGES) : [];
  const pages = raw.map((page, index) => normalizePage(page, index));
  if (!pages.length) pages.push(normalizePage({ keys: value.slots }, 0));
  const page = Math.trunc(Number(value.page));
  return {
    version: DECK_STATE_VERSION,
    enabled: value.enabled === true,
    pages,
    page: Number.isFinite(page) ? Math.min(pages.length - 1, Math.max(0, page)) : 0,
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

export function controlSound(state: DeckState, kind: DeckControlKind, index: number): string {
  if (!isControlKind(kind)) return '';
  if (!Number.isInteger(index) || index < 0 || index >= CONTROL_COUNT[kind]) return '';
  if (kind === 'key') return pageKeys(state)[index] ?? '';
  return state[kind === 'side' ? 'side' : 'encoders'][index] ?? '';
}

/**
 * One control's sound, as a new state. An unknown control changes nothing.
 * A screen key writes to the page that is on the deck, not to some other page.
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
  if (kind === 'key') {
    const pages = [...state.pages];
    const keys = [...pages[state.page].keys];
    keys[index] = id;
    pages[state.page] = { ...pages[state.page], keys };
    return { ...state, pages };
  }
  const field = kind === 'side' ? 'side' : 'encoders';
  const list = [...state[field]];
  list[index] = id;
  return { ...state, [field]: list };
}

export function slotSound(state: DeckState, slot: number): string {
  return controlSound(state, 'key', slot);
}

function wrapSlot(slot: number, count = DEFAULT_COUNTS.keys): number {
  const size = Math.max(1, count);
  return ((slot % size) + size) % size;
}

export function nextSlot(slot: number, delta: number, count = DEFAULT_COUNTS.keys): number {
  return wrapSlot(slot + delta, count);
}

/** A page index that exists, whatever was asked for. */
export function pageIndex(state: DeckState, index: number): number {
  const asked = Math.trunc(Number(index));
  if (!Number.isFinite(asked)) return state.page;
  return Math.min(state.pages.length - 1, Math.max(0, asked));
}

export function selectPage(state: DeckState, index: number): DeckState {
  const next = pageIndex(state, index);
  return next === state.page ? state : { ...state, page: next };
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
  return next === state.page ? state : { ...state, page: next };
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
  return { ...state, pages, page: at };
}

/** A page goes away; the board always keeps one. */
export function removePage(state: DeckState, index: number): DeckState {
  if (state.pages.length < 2) return state;
  const at = pageIndex(state, index);
  const pages = state.pages.filter((_, position) => position !== at);
  return { ...state, pages, page: Math.min(at, pages.length - 1) };
}

/** A stable name for one control, so a release finds its own hold again. */
export function controlName(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

/**
 * The layout, in one place:
 *
 *   screen key 1-6   play the sound on that key of the visible page, and stop
 *                    it on the next press
 *   side key ↑       its sound, or the page before this one
 *   side key home    its sound, or stop every sound (STOP SFX)
 *   side key ↓       its sound, or the page after this one
 *   encoder 1 twist  sounds volume
 *   encoder 1 press  its sound, or mute the sounds volume
 *   encoder 2 twist  point at the next or previous slot
 *   encoder 2 press  its sound, or play or stop the slot it points at
 *   encoder 3 twist  master volume
 *   encoder 3 press  its sound, or mute the master volume
 *
 * A 15-key deck has only screen keys, so each of its keys plays its own sound
 * and does nothing else when it has none.
 *
 * A control with a sound sends a press and a release; the window repeats the
 * sound while the control stays down and stops it on the next press.
 */
export function actionForInput(
  input: DeckInput,
  state: DeckState,
  counts: DeckCounts = DEFAULT_COUNTS,
): DeckAction | null {
  if (input.type === 'key') {
    const isScreenKey = input.index < counts.keys;
    const kind: DeckControlKind = isScreenKey ? 'key' : 'side';
    const index = isScreenKey ? input.index : input.index - counts.keys;
    const soundId = controlSound(state, kind, index);
    if (!input.down) {
      return soundId ? { type: 'release', control: controlName(kind, index) } : null;
    }
    if (soundId) return { type: 'press', control: controlName(kind, index), soundId };
    // The side keys only exist on the 9-control deck; their fallback jobs are
    // numbered from the first side key.
    if (counts.side > 0 && input.index === counts.keys) return { type: 'page', delta: -1 };
    if (counts.side > 0 && input.index === counts.keys + 1) return { type: 'stopAll' };
    if (counts.side > 0 && input.index === counts.keys + 2) return { type: 'page', delta: 1 };
    return null;
  }

  if (input.type === 'encoderTwist') {
    if (input.index === 0) return { type: 'volume', target: 'sounds', delta: input.delta };
    if (input.index === 1) {
      return { type: 'select', slot: nextSlot(state.selected, input.delta, counts.keys) };
    }
    if (input.index === 2) return { type: 'volume', target: 'master', delta: input.delta };
    return null;
  }

  // The middle encoder falls back to the slot it points at.
  const fallback = input.index === 1 ? slotSound(state, state.selected) : '';
  const soundId = controlSound(state, 'encoder', input.index) || fallback;
  if (!input.down) {
    return soundId ? { type: 'release', control: controlName('encoder', input.index) } : null;
  }
  if (soundId) return { type: 'press', control: controlName('encoder', input.index), soundId };
  if (input.index === 0) return { type: 'mute', target: 'sounds' };
  if (input.index === 2) return { type: 'mute', target: 'master' };
  return null;
}
