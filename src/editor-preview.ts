import type { SoundSettings } from './editor-settings.js';
import type { Sound } from './types.js';

export type PreviewField =
  | 'trimStart'
  | 'trimEnd'
  | 'fadeIn'
  | 'fadeOut'
  | 'volume'
  | 'speed'
  | 'normalize'
  | 'start';

export type PreviewTone = 'now' | 'before';
export type PreviewChange = 'live' | 'restart';

/** Which sound controls can change a running preview in place. */
export function previewChangeMode(field: PreviewField | 'loop'): PreviewChange {
  return field === 'trimStart' || field === 'trimEnd' || field === 'loop' ? 'restart' : 'live';
}

export type PreviewRange = { from: number; maxSeconds: number };

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const finite = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/**
 * Where a short automatic preview starts and how long it may play, for the control
 * that just changed. `from` is a fraction of the file; `maxSeconds` is wall time.
 */
export function autoPreviewRange(sound: Sound, field: PreviewField): PreviewRange {
  const duration = Math.max(0, finite(sound.duration, 0));
  const rawSpeed = finite(sound.speed, 1);
  const speed = clamp(rawSpeed > 0 ? rawSpeed : 1, 0.25, 4);
  const trimStart = clamp(finite(sound.trimStart, 0), 0, 1);
  const trimEnd = Math.max(trimStart + 0.01, clamp(finite(sound.trimEnd, 1), 0, 1));
  if (duration <= 0) return { from: trimStart, maxSeconds: 4 };
  const playSeconds = ((trimEnd - trimStart) * duration) / speed;
  const minPlay = Math.max(0.1, playSeconds);

  const spanFrom = (wallSeconds: number): number => {
    const span = (wallSeconds * speed) / duration;
    return clamp(trimEnd - span, trimStart, trimEnd);
  };

  if (field === 'trimStart') {
    return { from: trimStart, maxSeconds: Math.min(4, minPlay) };
  }
  if (field === 'trimEnd') {
    const windowSeconds = Math.min(playSeconds, 2.5);
    return { from: spanFrom(windowSeconds), maxSeconds: Math.min(4, minPlay) };
  }
  if (field === 'fadeIn') {
    const fade = Math.max(0, finite(sound.fadeIn, 0)) / 1000;
    const wanted = Math.min(4.5, Math.max(1.5, fade + 0.5));
    return { from: trimStart, maxSeconds: Math.min(wanted, minPlay) };
  }
  if (field === 'fadeOut') {
    const fade = Math.max(0, finite(sound.fadeOut, 0)) / 1000;
    const wanted = Math.min(4.5, Math.max(2.5, fade + 0.3));
    return { from: spanFrom(Math.min(playSeconds, wanted)), maxSeconds: Math.min(wanted, minPlay) };
  }
  return { from: trimStart, maxSeconds: Math.min(4, minPlay) };
}

/** The sound to preview: current settings, or the ones saved when the editor opened. */
export function previewSound(sound: Sound, before: SoundSettings | null, tone: PreviewTone): Sound {
  if (tone !== 'before' || !before) return sound;
  return { ...sound, ...before };
}

/** Wall-clock seconds left in a limited preview after it has played for `elapsedSeconds`. */
export function remainingPreviewSeconds(maxSeconds: number, elapsedSeconds: number): number {
  const total = finite(maxSeconds, 0);
  if (total <= 0) return 0;
  return Math.max(0, total - Math.max(0, finite(elapsedSeconds, 0)));
}

/** Where a click on the wave starts a preview, inside the trimmed part of that version. */
export function clampPreviewFrom(sound: Sound, fraction: number): number {
  const trimStart = clamp(finite(sound.trimStart, 0), 0, 1);
  const trimEnd = Math.max(trimStart, clamp(finite(sound.trimEnd, 1), 0, 1));
  return clamp(finite(fraction, trimStart), trimStart, Math.max(trimStart, trimEnd - 0.001));
}

/** A ticked loudness match needs a measurement before the preview can sound right. */
export function needsLoudnessForNormalize(sound: Sound, checked: boolean): boolean {
  return checked && (sound.lufs === undefined || sound.peak === undefined);
}
