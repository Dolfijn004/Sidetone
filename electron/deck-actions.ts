/**
 * What a press on the deck does. Kept apart from the hardware and from
 * Electron, so both can be tested on their own.
 *
 * Every control can carry a sound: the six screen keys, the three side keys and
 * the three encoder presses. A control with no sound keeps its normal job
 * (pointing at a slot, stopping everything, the volume).
 */
import { SLOT_COUNT, type DeckInput } from './deck-protocol.js';

export type DeckVolumeTarget = 'sounds' | 'master';

export type DeckControlKind = 'key' | 'side' | 'encoder';

export type DeckAction =
  | { type: 'trigger'; soundId: string }
  | { type: 'stopAll' }
  | { type: 'volume'; target: DeckVolumeTarget; delta: number }
  | { type: 'mute'; target: DeckVolumeTarget }
  | { type: 'select'; slot: number };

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
};

export const DECK_STATE_VERSION = 2;
export const SIDE_COUNT = 3;
export const ENCODER_COUNT = 3;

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

export function defaultDeckState(): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    slots: blanks(SLOT_COUNT),
    side: blanks(SIDE_COUNT),
    encoders: blanks(ENCODER_COUNT),
    selected: 0,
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

function wrapSlot(slot: number): number {
  return ((slot % SLOT_COUNT) + SLOT_COUNT) % SLOT_COUNT;
}

export function nextSlot(slot: number, delta: number): number {
  return wrapSlot(slot + delta);
}

/**
 * The layout, in one place:
 *
 *   screen key 1-6   play or stop the sound on that key
 *   side key 6 (up)  its sound, or point at the previous slot
 *   side key 7 (home) its sound, or stop every sound
 *   side key 8 (down) its sound, or point at the next slot
 *   encoder 1 twist  sounds volume
 *   encoder 1 press  its sound, or mute the sounds volume
 *   encoder 2 twist  point at the next or previous slot
 *   encoder 2 press  its sound, or play or stop the slot it points at
 *   encoder 3 twist  master volume
 *   encoder 3 press  its sound, or mute the master volume
 */
export function actionForInput(input: DeckInput, state: DeckState): DeckAction | null {
  if (input.type === 'key') {
    if (!input.down) return null;
    if (input.index < SLOT_COUNT) {
      const soundId = slotSound(state, input.index);
      return soundId ? { type: 'trigger', soundId } : null;
    }
    const side = controlSound(state, 'side', input.index - SLOT_COUNT);
    if (side) return { type: 'trigger', soundId: side };
    if (input.index === 6) return { type: 'select', slot: nextSlot(state.selected, -1) };
    if (input.index === 7) return { type: 'stopAll' };
    if (input.index === 8) return { type: 'select', slot: nextSlot(state.selected, 1) };
    return null;
  }

  if (input.type === 'encoderTwist') {
    if (input.index === 0) return { type: 'volume', target: 'sounds', delta: input.delta };
    if (input.index === 1) return { type: 'select', slot: nextSlot(state.selected, input.delta) };
    if (input.index === 2) return { type: 'volume', target: 'master', delta: input.delta };
    return null;
  }

  if (!input.down) return null;
  const pressed = controlSound(state, 'encoder', input.index);
  if (pressed) return { type: 'trigger', soundId: pressed };
  if (input.index === 0) return { type: 'mute', target: 'sounds' };
  if (input.index === 1) {
    const soundId = slotSound(state, state.selected);
    return soundId ? { type: 'trigger', soundId } : null;
  }
  if (input.index === 2) return { type: 'mute', target: 'master' };
  return null;
}
