/**
 * What the deck shows and what a press does. Kept apart from the hardware and
 * from Electron, so both can be tested on their own.
 */
import { SLOT_COUNT, type DeckInput } from './deck-protocol.js';

export type DeckVolumeTarget = 'sounds' | 'master';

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
  /** The slot the middle encoder and the side keys point at. */
  selected: number;
};

export const DECK_STATE_VERSION = 1;

export function defaultDeckState(): DeckState {
  return {
    version: DECK_STATE_VERSION,
    enabled: false,
    slots: Array.from({ length: SLOT_COUNT }, () => ''),
    selected: 0,
  };
}

/** Never trusts the file: a broken or older deck.json still gives six slots. */
export function normalizeDeckState(input: unknown): DeckState {
  const value = (input ?? {}) as Partial<DeckState>;
  const slots = Array.from({ length: SLOT_COUNT }, (_, index) => {
    const entry = Array.isArray(value.slots) ? value.slots[index] : undefined;
    return typeof entry === 'string' ? entry.trim() : '';
  });
  const selected = Math.trunc(Number(value.selected));
  return {
    version: DECK_STATE_VERSION,
    enabled: value.enabled === true,
    slots,
    selected: Number.isFinite(selected) ? Math.min(SLOT_COUNT - 1, Math.max(0, selected)) : 0,
  };
}

export function slotSound(state: DeckState, slot: number): string {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return '';
  return state.slots[slot] ?? '';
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
 *   screen key 1-6   play or stop the sound in that slot
 *   side key 6 (up)  point at the previous slot
 *   side key 7 (home) stop every sound
 *   side key 8 (down) point at the next slot
 *   encoder 1 twist  sounds volume
 *   encoder 1 press  mute or unmute the sounds volume
 *   encoder 2 twist  point at the next or previous slot
 *   encoder 2 press  play or stop the slot it points at, like that key
 *   encoder 3 twist  master volume
 *   encoder 3 press  mute or unmute the master volume
 */
export function actionForInput(input: DeckInput, state: DeckState): DeckAction | null {
  if (input.type === 'key') {
    if (!input.down) return null;
    if (input.index < SLOT_COUNT) {
      const soundId = slotSound(state, input.index);
      return soundId ? { type: 'trigger', soundId } : null;
    }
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
  if (input.index === 0) return { type: 'mute', target: 'sounds' };
  if (input.index === 1) {
    const soundId = slotSound(state, state.selected);
    return soundId ? { type: 'trigger', soundId } : null;
  }
  if (input.index === 2) return { type: 'mute', target: 'master' };
  return null;
}
