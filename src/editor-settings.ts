import type { PlaybackMode, Sound, SoundOutput } from './types.js';

/** The per-pad settings that shape how a sound plays. Copy, paste and reset use these. */
export type SoundSettings = {
  volume: number;
  speed: number;
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  loop: boolean;
  toggle: boolean;
  playback: PlaybackMode;
  output: SoundOutput;
};

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  volume: 1,
  speed: 1,
  trimStart: 0,
  trimEnd: 1,
  fadeIn: 0,
  fadeOut: 0,
  normalize: false,
  loop: false,
  toggle: false,
  playback: 'overlap',
  output: 'both',
};

export function soundSettings(sound: Sound): SoundSettings {
  return {
    volume: sound.volume,
    speed: sound.speed ?? 1,
    trimStart: sound.trimStart,
    trimEnd: sound.trimEnd,
    fadeIn: sound.fadeIn ?? 0,
    fadeOut: sound.fadeOut ?? 0,
    normalize: sound.normalize === true,
    loop: sound.loop === true,
    toggle: sound.toggle === true,
    playback: sound.playback ?? 'overlap',
    output: sound.output ?? 'both',
  };
}

export function applySoundSettings(sound: Sound, settings: SoundSettings): void {
  const next = { ...settings };
  const trimStart = Math.max(0, Math.min(0.99, Number.isFinite(next.trimStart) ? next.trimStart : 0));
  const trimEnd = Math.max(trimStart + 0.01, Math.min(1, Number.isFinite(next.trimEnd) ? next.trimEnd : 1));
  sound.volume = next.volume;
  sound.speed = next.speed;
  sound.trimStart = trimStart;
  sound.trimEnd = trimEnd;
  sound.fadeIn = next.fadeIn;
  sound.fadeOut = next.fadeOut;
  sound.normalize = next.normalize === true;
  sound.loop = next.loop === true;
  sound.toggle = next.toggle === true;
  sound.playback = next.playback;
  sound.output = next.output;
}

export function sameSoundSettings(a: SoundSettings, b: SoundSettings): boolean {
  return (
    a.volume === b.volume &&
    a.speed === b.speed &&
    a.trimStart === b.trimStart &&
    a.trimEnd === b.trimEnd &&
    a.fadeIn === b.fadeIn &&
    a.fadeOut === b.fadeOut &&
    a.normalize === b.normalize &&
    a.loop === b.loop &&
    a.toggle === b.toggle &&
    a.playback === b.playback &&
    a.output === b.output
  );
}

export function isDefaultSoundSettings(settings: SoundSettings): boolean {
  return sameSoundSettings(settings, DEFAULT_SOUND_SETTINGS);
}
