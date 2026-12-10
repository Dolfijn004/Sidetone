/**
 * What a control on the deck does while it is held.
 *
 * A press starts the sound at once and starts it again every `repeatMs` while
 * the control stays down; the copies pile up, so nothing is cut off. A press
 * while that sound is still playing stops it instead of starting one more.
 *
 * The player is asked how things stand at the moment of the press, never a flag
 * from before, so a short beep that already finished starts again instead of
 * being taken for a stop.
 *
 * No DOM and no audio here: the page hands in the four things it needs, so the
 * rhythm can be measured in a test.
 */
export const DEFAULT_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;

export function clampRepeatMs(value: unknown): number {
  const ms = Math.trunc(Number(value));
  if (!Number.isFinite(ms)) return DEFAULT_REPEAT_MS;
  return Math.min(MAX_REPEAT_MS, Math.max(MIN_REPEAT_MS, ms));
}

export type HoldHooks = {
  /** Is this sound playing right now? */
  isPlaying(soundId: string): boolean;
  /** Start one more copy; the copies already playing keep going. */
  start(soundId: string): void;
  /** Stop every copy of this sound, with the player's own fade. */
  stop(soundId: string): void;
  /** Call `callback` every `ms` milliseconds; the result is the timer. */
  every(callback: () => void, ms: number): unknown;
  cancel(timer: unknown): void;
};

export type PressResult = 'started' | 'stopped' | 'ignored';

export class DeckHolds {
  private timers = new Map<string, unknown>();
  private repeatMs: number;

  constructor(
    private hooks: HoldHooks,
    repeatMs: number = DEFAULT_REPEAT_MS,
  ) {
    this.repeatMs = clampRepeatMs(repeatMs);
  }

  /** The tempo, in milliseconds: read from deck.json and kept in range. */
  get repeat(): number {
    return this.repeatMs;
  }

  setRepeatMs(value: unknown): void {
    this.repeatMs = clampRepeatMs(value);
  }

  /** The controls that are still down, by name. */
  held(): string[] {
    return [...this.timers.keys()];
  }

  press(control: string, soundId: string): PressResult {
    // A second report for the same hold is not a new press.
    if (this.timers.has(control)) return 'ignored';
    if (this.hooks.isPlaying(soundId)) {
      this.hooks.stop(soundId);
      return 'stopped';
    }
    this.hooks.start(soundId);
    const timer = this.hooks.every(() => this.hooks.start(soundId), this.repeatMs);
    this.timers.set(control, timer);
    return 'started';
  }

  /** The control came up: stop repeating at once. */
  release(control: string): void {
    if (!this.timers.has(control)) return;
    const timer = this.timers.get(control);
    this.timers.delete(control);
    this.hooks.cancel(timer);
  }

  /** Let go of every control, for a page that is redrawn or a deck that left. */
  clear(): void {
    for (const control of [...this.timers.keys()]) this.release(control);
  }
}
