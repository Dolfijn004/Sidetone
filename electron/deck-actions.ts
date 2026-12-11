/**
 * What a press on the deck does. Kept apart from the hardware and from
 * Electron, so both can be tested on their own.
 *
 * Every control can carry a sound: a screen key, a side key and an encoder
 * press. A control with no sound keeps its normal job (pointing at a slot,
 * stopping everything, the volume). A 15-key deck has no side keys and no
 * encoders, so its keys only ever play the sound on them.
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

export type DeckState = {
  version: number;
  /** The user switched the deck on for Sidetone. */
  enabled: boolean;
  /** Sound id per screen key, or `''` for a free slot. */
  slots: string[];
  /** Sound id per side key (up, home, down), or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  /** The slot the middle encoder and the side keys point at. */
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

export const DECK_STATE_VERSION = 3;
export const SIDE_COUNT = 3;
export const ENCODER_COUNT = 3;
export const DECK_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;

const CONTROL_COUNT: Record<DeckControlKind, number> = {
  key: SLOT_COUNT,
  side: SIDE_COUNT,
  encoder: ENCODER_COUNT,
};

const CONTROL_FIELD: Record<DeckControlKind, 'slots' | 'side' | 'encoders'> = {
  key: 'slots',
  side: 'side',
  encoder: 'encoders',
};

function blanks(count: number): string[] {
  return Array.from({ length: count }, () => '');
}

/** A repeat tempo from the file or from the page, kept in a usable range. */
export function clampRepeatMs(value: unknown): number {
  const ms = Math.trunc(Number(value));
  if (!Number.isFinite(ms)) return DECK_REPEAT_MS;
  return Math.min(MAX_REPEAT_MS, Math.max(MIN_REPEAT_MS, ms));
}

export function defaultDeckState(): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    slots: blanks(SLOT_COUNT),
    side: blanks(SIDE_COUNT),
    encoders: blanks(ENCODER_COUNT),
    selected: 0,
    repeatMs: DECK_REPEAT_MS,
  };
}

function readList(value: unknown, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const entry = Array.isArray(value) ? value[index] : undefined;
    return typeof entry === 'string' ? entry.trim() : '';
  });
}

/** Never trusts the file: a broken or older deck.json still gives every control. */
export function normalizeDeckState(input: unknown): DeckState {
  const value = (input ?? {}) as Partial<DeckState>;
  const selected = Math.trunc(Number(value.selected));
  return {
    version: DECK_STATE_VERSION,
    enabled: value.enabled === true,
    slots: readList(value.slots, SLOT_COUNT),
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

export function controlSound(state: DeckState, kind: DeckControlKind, index: number): string {
  if (!isControlKind(kind)) return '';
  if (!Number.isInteger(index) || index < 0 || index >= CONTROL_COUNT[kind]) return '';
  return state[CONTROL_FIELD[kind]][index] ?? '';
}

/** One control's sound, as a new state. An unknown control changes nothing. */
export function setControlSound(
  state: DeckState,
  kind: DeckControlKind,
  index: number,
  soundId: string,
): DeckState {
  if (!isControlKind(kind)) return state;
  if (!Number.isInteger(index) || index < 0 || index >= CONTROL_COUNT[kind]) return state;
  const field = CONTROL_FIELD[kind];
  const list = [...state[field]];
  list[index] = typeof soundId === 'string' ? soundId.trim() : '';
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

/** A stable name for one control, so a release finds its own hold again. */
export function controlName(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

/**
 * The layout, in one place:
 *
 *   screen key 1-6   play the sound on that key, and stop it on the next press
 *   side key 6 (up)  its sound, or point at the previous slot
 *   side key 7 (home) its sound, or stop every sound
 *   side key 8 (down) its sound, or point at the next slot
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
    if (counts.side > 0 && input.index === counts.keys) {
      return { type: 'select', slot: nextSlot(state.selected, -1, counts.keys) };
    }
    if (counts.side > 0 && input.index === counts.keys + 1) return { type: 'stopAll' };
    if (counts.side > 0 && input.index === counts.keys + 2) {
      return { type: 'select', slot: nextSlot(state.selected, 1, counts.keys) };
    }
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
